"""The arrangement of the house, stored once for the whole integration.

What the owner changed about the automatic layout (ADR-0011): moved panels,
settings of a surface, obstacles, hidden facades and the turn of the house. The
sidebar page edits it, and every card without an arrangement of its own is drawn with it
(ADR-0012). It has a store of its own, so the learned data and this never
overwrite each other.
"""

from __future__ import annotations

import logging
import math
import re
from collections.abc import Callable
from typing import Any

import voluptuous as vol
from homeassistant.core import HomeAssistant
from homeassistant.helpers import config_validation as cv
from homeassistant.helpers.storage import Store

from .const import DOMAIN, SUBENTRY_FACADE, SUBENTRY_SURFACE
from .panels import PANEL_LABEL, panels_of

_LOGGER = logging.getLogger(__name__)

STORAGE_VERSION = 1
# Far beyond any house; keeps nonsense out of the store and off the screen.
_FAR = 200
_MANY = 100
# The ID Home Assistant gives to a subentry, a ULID.
_ID = re.compile(r"[0-7][0-9A-HJKMNP-TV-Z]{25}")


def _whole(low: int, high: int) -> vol.All:
    """A whole number; not ``True``, which Python takes for 1."""

    def check(value: Any) -> int:
        if type(value) is not int:
            raise vol.Invalid("expected a whole number")
        return value

    return vol.All(check, vol.Range(low, high))


def _finite(low: float, high: float) -> vol.All:
    def check(value: Any) -> float:
        if type(value) not in (int, float) or not math.isfinite(value):
            raise vol.Invalid("expected a number")
        return value

    return vol.All(check, vol.Range(low, high))


_PLACE = vol.ExactSequence([_whole(-_FAR, _FAR), _whole(-_FAR, _FAR)])
_LENGTH = _finite(0.5, _MANY)


def _schema(extra: int) -> vol.Schema:
    surface = vol.Schema(
        {
            vol.Optional("columns"): _whole(1, _MANY),
            vol.Optional("mirror"): bool,
            vol.Optional("from_ridge"): bool,
            vol.Optional("column_first"): bool,
            vol.Optional("upright"): bool,
            vol.Optional("move"): vol.ExactSequence(
                [_finite(-_FAR, _FAR), _finite(-_FAR, _FAR)]
            ),
            vol.Optional("panels"): {cv.string: _PLACE},
        },
        extra=extra,
    )
    obstacle = vol.Schema(
        {
            vol.Required("type"): vol.In(("dormer", "chimney", "window")),
            vol.Required("surface"): cv.string,
            vol.Required("row"): _finite(-_FAR, _FAR),
            vol.Required("column"): _finite(-_FAR, _FAR),
            vol.Required("width"): _LENGTH,
            vol.Required("height"): _LENGTH,
        },
        extra=extra,
    )
    return vol.Schema(
        {
            vol.Optional("rotate"): vol.All(_whole(0, 270), vol.In((0, 90, 180, 270))),
            vol.Optional("surfaces"): {cv.string: surface},
            vol.Optional("obstacles"): vol.All([obstacle], vol.Length(max=_MANY)),
            vol.Optional("hidden_facades"): vol.All([cv.string], vol.Length(max=_MANY)),
        },
        extra=extra,
    )


# Stricter than `validateConfig` in frontend/config.js, which lets unknown keys
# pass and sets no upper limits: this one is stored for the whole house.
SCHEMA = _schema(vol.PREVENT_EXTRA)
# For reading the store, where a newer version may have left more.
_LENIENT = _schema(vol.REMOVE_EXTRA)


class UnknownSurface(Exception):
    """An arrangement names a surface the plant never had."""


_NOTHING = object()


def _salvage(value: Any, accepts: Callable[[Any], bool]) -> Any:
    """Return ``value`` without the smallest parts that are not accepted."""
    if accepts(value):
        return value
    kept: Any = _NOTHING
    if isinstance(value, dict):
        kept = {}
        for key, part in value.items():
            found = _salvage(part, lambda p, key=key: accepts({key: p}))
            if found is not _NOTHING:
                kept[key] = found
    elif isinstance(value, list):
        kept = [part for part in value if accepts([part])]
    return kept if accepts(kept) else _NOTHING


def _readable(stored: Any) -> dict[str, Any]:
    """Return what this version can read of a stored arrangement."""

    def accepts(value: Any) -> bool:
        try:
            _LENIENT(value)
        except vol.Invalid:
            return False
        return True

    kept = _salvage(stored, accepts)
    return {} if kept is _NOTHING else _LENIENT(kept)


def _store(hass: HomeAssistant, entry_id: str) -> Store[dict[str, Any]]:
    return Store(hass, STORAGE_VERSION, f"{DOMAIN}.{entry_id}.arrangement")


class Arrangement:
    """Keeps the arrangement of one plant; empty means automatic."""

    def __init__(self, hass: HomeAssistant, entry: Any) -> None:
        self._entry = entry
        self._store = _store(hass, entry.entry_id)
        self._stored: dict[str, Any] = {}

    async def async_load(self) -> None:
        """Read the store without what this version cannot read.

        The file stays as it is until somebody saves an arrangement, so a newer
        version finds everything again.
        """
        stored = await self._store.async_load() or {}
        self._stored = _readable(stored)
        if self._stored != stored:
            _LOGGER.warning(
                "Parts of the stored arrangement are not readable and left out. "
                "The file keeps them until an arrangement is saved"
            )

    def _labels(self) -> dict[str, set[str]]:
        """Surface ID -> labels of its panels."""
        return {
            s.subentry_id: {p[PANEL_LABEL] for p in panels_of(s.data)}
            for s in self._entry.subentries.values()
            if s.subentry_type == SUBENTRY_SURFACE
        }

    def _facades(self, keys: list[str]) -> list[str]:
        """The IDs of the facades with one of these IDs or names."""
        return [
            s.subentry_id
            for s in self._entry.subentries.values()
            if s.subentry_type == SUBENTRY_FACADE
            and (s.subentry_id in keys or s.title in keys)
        ]

    @property
    def current(self) -> dict[str, Any]:
        """The arrangement without what is no longer there."""
        labels = self._labels()
        surfaces = {}
        for surface, changes in self._stored.get("surfaces", {}).items():
            if surface not in labels:
                continue
            kept = dict(changes)
            if panels := {
                label: place
                for label, place in kept.pop("panels", {}).items()
                if label in labels[surface]
            }:
                kept["panels"] = panels
            if kept:
                surfaces[surface] = kept
        obstacles = [
            o for o in self._stored.get("obstacles", ()) if o["surface"] in labels
        ]
        result: dict[str, Any] = {}
        if rotate := self._stored.get("rotate"):
            result["rotate"] = rotate
        if surfaces:
            result["surfaces"] = surfaces
        if obstacles:
            result["obstacles"] = obstacles
        if hidden := self._facades(self._stored.get("hidden_facades", [])):
            result["hidden_facades"] = hidden
        return result

    async def async_set(self, arrangement: dict[str, Any]) -> dict[str, Any]:
        """Store a checked arrangement at once and return it as stored.

        The editor may name a surface or facade by its name or its ID. Stored is
        the ID, so the arrangement stays when one is renamed. What is gone is no
        error and left out, as in ``current``: somebody may have removed it while
        another window was still arranging. A name nobody has is a mistake.
        """
        known = self._labels()
        by_name: dict[str, list[str]] = {}
        for surface in known:
            title = self._entry.subentries[surface].title
            by_name.setdefault(title, []).append(surface)

        def identify(key: str) -> str:
            if key in known:
                return key
            if len(found := by_name.get(key, [])) == 1:
                return found[0]
            if _ID.fullmatch(key):
                return key
            raise UnknownSurface(key)

        self._stored = {
            **arrangement,
            "surfaces": {
                identify(key): changes
                for key, changes in arrangement.get("surfaces", {}).items()
            },
            "obstacles": [
                {**o, "surface": identify(o["surface"])}
                for o in arrangement.get("obstacles", ())
            ],
        }
        self._stored = self.current
        if self._stored:
            await self._store.async_save(self._stored)
        else:
            await self._store.async_remove()
        return self._stored


async def async_remove(hass: HomeAssistant, entry_id: str) -> None:
    """Delete the arrangement of an entry that is removed."""
    await _store(hass, entry_id).async_remove()
