"""The dashboard card: serving its files and telling it what the plant is.

The card (``frontend/``) reads states like any other. What it cannot read from
them is which panels belong together, which way they face and what their
entities are called; the ``bright_side/layout`` command answers that
(ADR-0011). ``bright_side/forecast`` tells what every panel should deliver
during the rest of today. ``bright_side/shading`` tells which shade is known and
what it takes from the direct sun of a year, and two commands for
administrators correct it (ADR-0004).
``bright_side/changes`` tells open cards when to ask again.
"""

from __future__ import annotations

import asyncio
from datetime import date
from hashlib import sha256
from pathlib import Path
from typing import Any

import voluptuous as vol
from homeassistant.components import websocket_api
from homeassistant.components.http import StaticPathConfig
from homeassistant.config_entries import ConfigEntryState, ConfigSubentry
from homeassistant.core import HomeAssistant, callback
from homeassistant.helpers import config_validation as cv
from homeassistant.helpers import entity_registry as er
from homeassistant.helpers.dispatcher import (
    async_dispatcher_connect,
    async_dispatcher_send,
)
from homeassistant.util import dt as dt_util
from homeassistant.util.hass_dict import HassKey

from .const import (
    CONF_AZIMUTH,
    CONF_PEAK_POWER,
    CONF_POWER,
    CONF_TILT,
    DOMAIN,
    SUBENTRY_FACADE,
    SUBENTRY_SURFACE,
)
from .coordinator import IntegrationConfigEntry
from .engine.forecast import CURVE_STEP
from .engine.plant import Surface
from .engine.shade_year import ShadeYear, shade_years
from .engine.shading import BIN_AZIMUTH, BIN_ELEVATION
from .panels import PANEL_ENTITY, PANEL_ID, PANEL_LABEL, panels_of

CARD_FILENAME = "bright-side-card.js"
FRONTEND = Path(__file__).parent / "frontend"

CARD_URL: HassKey[str] = HassKey(f"{DOMAIN}_card_url")
_CHANGED = f"{DOMAIN}_plant_changed"

# What the shade of a year was calculated from, and the calculation.
type _YearInput = tuple[
    tuple[Surface, ...], dict[str, dict[str, float]], float, float, date
]
type _Years = asyncio.Future[dict[str, ShadeYear | None]]
_YEARS: HassKey[dict[str, tuple[_YearInput, _Years]]] = HassKey(f"{DOMAIN}_years")


def _fingerprint() -> str:
    """A name for exactly these files.

    The card is several modules that import each other by relative path. With
    the fingerprint in the folder every one of them gets a new address when
    any of them changes; a ``?v=`` on the first would leave the browser with
    old versions of the others.
    """
    digest = sha256()
    for path in sorted(FRONTEND.glob("*.js")):
        digest.update(path.name.encode())
        digest.update(path.read_bytes())
    return digest.hexdigest()[:12]


async def async_register(hass: HomeAssistant) -> None:
    """Serve the card and answer its commands, once per Home Assistant run."""
    folder = f"/{DOMAIN}/{await hass.async_add_executor_job(_fingerprint)}"
    await hass.http.async_register_static_paths(
        [StaticPathConfig(folder, str(FRONTEND), cache_headers=True)]
    )
    hass.data[CARD_URL] = f"{folder}/{CARD_FILENAME}"
    for command in (
        _ws_layout,
        _ws_forecast,
        _ws_shading,
        _ws_accept_shade,
        _ws_forget_shade,
        _ws_changes,
    ):
        websocket_api.async_register_command(hass, command)


@callback
def async_announce(hass: HomeAssistant) -> None:
    """Tell every open card that the plant, its arrangement or shade changed."""
    async_dispatcher_send(hass, _CHANGED)


@callback
def async_follow(hass: HomeAssistant, entry: IntegrationConfigEntry) -> None:
    """Announce the plant as soon as it can be asked about.

    Every change of a surface or facade reloads the entry, and while it is
    being set up the commands here still answer that there is none.
    """

    @callback
    def changed() -> None:
        if entry.state is ConfigEntryState.LOADED:
            async_announce(hass)

    entry.async_on_unload(entry.async_on_state_change(changed))


@callback
@websocket_api.websocket_command({vol.Required("type"): f"{DOMAIN}/changes"})
def _ws_changes(
    hass: HomeAssistant,
    connection: websocket_api.ActiveConnection,
    msg: dict[str, Any],
) -> None:
    """Say when to ask again, not what changed: no plant, no reading."""

    @callback
    def tell() -> None:
        connection.send_event(msg["id"])

    connection.subscriptions[msg["id"]] = async_dispatcher_connect(hass, _CHANGED, tell)
    connection.send_result(msg["id"])


def _command(name: str) -> dict[vol.Marker, Any]:
    """A question about a plant; the first one when none is named."""
    return {
        vol.Required("type"): f"{DOMAIN}/{name}",
        vol.Optional("entry_id"): cv.string,
    }


@callback
def _ids(hass: HomeAssistant, entry_id: str) -> dict[str, str]:
    """Entity IDs of the enabled entities by their unique ID."""
    registry = er.async_get(hass)
    return {
        e.unique_id: e.entity_id
        for e in er.async_entries_for_config_entry(registry, entry_id)
        if e.disabled_by is None
    }


def _surface(subentry: ConfigSubentry, ids: dict[str, str]) -> dict[str, Any]:
    owner, data = subentry.subentry_id, subentry.data
    panels = [
        {
            "label": panel[PANEL_LABEL],
            "power": panel[PANEL_ENTITY],
            "shading": ids.get(f"{owner}_{panel[PANEL_ID]}_shading"),
            "performance": ids.get(f"{owner}_{panel[PANEL_ID]}_performance"),
        }
        for panel in panels_of(data)
    ]
    return {
        "id": owner,
        "name": subentry.title,
        "azimuth": data[CONF_AZIMUTH],
        "tilt": data[CONF_TILT],
        "peak_power": data[CONF_PEAK_POWER],
        "panels": panels,
        "power": None if panels else data.get(CONF_POWER),
        "shading": ids.get(f"{owner}_shading"),
        "performance": ids.get(f"{owner}_performance"),
        "weak_panel": ids.get(f"{owner}_weak_panel"),
    }


def _facade(subentry: ConfigSubentry, ids: dict[str, str]) -> dict[str, Any]:
    owner = subentry.subentry_id
    return {
        "id": owner,
        "name": subentry.title,
        "azimuth": subentry.data[CONF_AZIMUTH],
        "tilt": subentry.data[CONF_TILT],
        "irradiance": ids.get(f"{owner}_facade_irradiance"),
        "shade": ids.get(f"{owner}_shade"),
    }


@callback
def loaded_entry(
    hass: HomeAssistant,
    connection: websocket_api.ActiveConnection,
    msg: dict[str, Any],
) -> IntegrationConfigEntry | None:
    """The plant a command is about; None after answering that there is none."""
    for entry in hass.config_entries.async_loaded_entries(DOMAIN):
        if msg.get("entry_id", entry.entry_id) == entry.entry_id:
            return entry
    connection.send_error(
        msg["id"], websocket_api.ERR_NOT_FOUND, "Bright Side is not set up"
    )
    return None


@callback
@websocket_api.websocket_command(_command("layout"))
def _ws_layout(
    hass: HomeAssistant,
    connection: websocket_api.ActiveConnection,
    msg: dict[str, Any],
) -> None:
    """Describe the plant and its arrangement; no location, no readings."""
    if (entry := loaded_entry(hass, connection, msg)) is None:
        return
    ids = _ids(hass, entry.entry_id)
    planes = list(entry.subentries.values())
    connection.send_result(
        msg["id"],
        {
            "entry_id": entry.entry_id,
            # Windows that were opened with older files compare it with their
            # own. Code of every earlier version reads it: never rename it.
            "frontend": hass.data[CARD_URL].split("/")[2],
            "arrangement": entry.runtime_data.arrangement.current,
            "forecast": {
                day: ids.get(f"{entry.entry_id}_forecast_energy_{day}")
                for day in ("today", "remaining_today", "tomorrow")
            },
            "surfaces": [
                _surface(s, ids) for s in planes if s.subentry_type == SUBENTRY_SURFACE
            ],
            "facades": [
                _facade(s, ids) for s in planes if s.subentry_type == SUBENTRY_FACADE
            ],
        },
    )


def _units(entry: IntegrationConfigEntry) -> dict[tuple[str, str | None], str]:
    """What learns its shading, by surface and label (None: the surface)."""
    units: dict[tuple[str, str | None], str] = {}
    for owner, subentry in entry.subentries.items():
        if subentry.subentry_type != SUBENTRY_SURFACE:
            continue
        panels = panels_of(subentry.data)
        units |= {(owner, p[PANEL_LABEL]): p[PANEL_ID] for p in panels}
        if not panels:
            units[owner, None] = owner
    return units


@callback
@websocket_api.websocket_command(_command("forecast"))
def _ws_forecast(
    hass: HomeAssistant,
    connection: websocket_api.ActiveConnection,
    msg: dict[str, Any],
) -> None:
    """Expected power per panel and direct sun per facade until midnight.

    Only quarter hours the forecast covers; no times without a forecast.
    ``complete`` tells whether that is all of the day that is left.
    """
    if (entry := loaded_entry(hass, connection, msg)) is None:
        return
    coordinator = entry.runtime_data.coordinator
    quarters = coordinator.rest_of_today()
    connection.send_result(
        msg["id"],
        {
            "minutes": int(CURVE_STEP.total_seconds() // 60),
            "times": [at.isoformat() for at in quarters],
            "complete": coordinator.covers_rest_of_today(),
            "panels": [
                {
                    "surface": surface,
                    "panel": label,
                    "watts": [round(p.get(unit, 0.0), 1) for p, _ in quarters.values()],
                }
                for (surface, label), unit in _units(entry).items()
            ],
            "facades": [
                {
                    "id": owner,
                    "direct": [
                        round(f.get(owner, 0.0), 1) for _, f in quarters.values()
                    ],
                }
                for owner, subentry in entry.subentries.items()
                if subentry.subentry_type == SUBENTRY_FACADE
            ],
        },
    )


def _years(
    hass: HomeAssistant, entry_id: str, wanted: _YearInput
) -> asyncio.Future[dict[str, ShadeYear | None]]:
    """The shade of a year, calculated anew only when what it rests on changed.

    The calculation is kept while it runs too, so that windows which ask at
    the same time share it. It gets copies: the measurement writes the maps on
    the loop meanwhile.
    """
    kept = hass.data.setdefault(_YEARS, {})
    if (last := kept.get(entry_id)) is not None and last[0] == wanted:
        # A failed calculation is not an answer to keep.
        if not last[1].done() or last[1].exception() is None:
            return last[1]
    surfaces, maps, latitude, longitude, day = wanted
    job = hass.async_add_executor_job(
        shade_years, surfaces, maps, latitude, longitude, day.year
    )
    kept[entry_id] = (wanted, job)
    return job


def _rounded(year: ShadeYear | None) -> dict[str, float] | None:
    if year is None:
        return None
    return {"blocked": round(year.blocked, 2), "learned": round(year.learned, 2)}


@websocket_api.websocket_command(_command("shading"))
@websocket_api.async_response
async def _ws_shading(
    hass: HomeAssistant,
    connection: websocket_api.ActiveConnection,
    msg: dict[str, Any],
) -> None:
    """Tell which shade is known, per panel and position of the sun.

    ``year`` is what it takes from the direct sun of a cloudless year.
    """
    if (entry := loaded_entry(hass, connection, msg)) is None:
        return
    plant = entry.runtime_data.coordinator.plant
    units = _units(entry)
    maps = {u: plant.shading[u].blocked() for u in units.values() if u in plant.shading}
    wanted = (
        plant.surfaces,
        maps,
        hass.config.latitude,
        hass.config.longitude,
        dt_util.now().date(),
    )
    # Shielded: one window that closes must not cancel it for the others.
    years = await asyncio.shield(_years(hass, entry.entry_id, wanted))
    connection.send_result(
        msg["id"],
        {
            "azimuth": BIN_AZIMUTH,
            "elevation": BIN_ELEVATION,
            "panels": [
                {
                    "surface": surface,
                    "panel": label,
                    "blocked": {
                        key: round(share, 3) for key, share in maps[unit].items()
                    },
                    "year": _rounded(years[unit]),
                }
                for (surface, label), unit in units.items()
                if unit in maps
            ],
        },
    )


_ONE_PANEL = {
    vol.Required("entry_id"): cv.string,
    vol.Required("surface"): cv.string,
    vol.Optional("panel", default=None): vol.Any(None, cv.string),
}


@callback
def _unit(
    hass: HomeAssistant,
    connection: websocket_api.ActiveConnection,
    msg: dict[str, Any],
) -> tuple[IntegrationConfigEntry, str] | None:
    """The plant and panel a command names; None after answering an error."""
    if (entry := loaded_entry(hass, connection, msg)) is None:
        return None
    unit = _units(entry).get((msg["surface"], msg["panel"]))
    if unit is None or unit not in entry.runtime_data.coordinator.plant.shading:
        connection.send_error(msg["id"], websocket_api.ERR_NOT_FOUND, "No such panel")
        return None
    return entry, unit


@websocket_api.require_admin
@websocket_api.websocket_command(
    {vol.Required("type"): f"{DOMAIN}/shading/accept", **_ONE_PANEL}
)
@websocket_api.async_response
async def _ws_accept_shade(
    hass: HomeAssistant,
    connection: websocket_api.ActiveConnection,
    msg: dict[str, Any],
) -> None:
    """Call the present shade of a panel normal."""
    if (found := _unit(hass, connection, msg)) is None:
        return
    entry, unit = found
    if not await entry.runtime_data.coordinator.async_accept_shade(unit):
        connection.send_error(
            msg["id"], "no_value", "No direct sun on this panel to measure shade with"
        )
        return
    connection.send_result(msg["id"])
    async_announce(hass)


@websocket_api.require_admin
@websocket_api.websocket_command(
    {vol.Required("type"): f"{DOMAIN}/shading/forget", **_ONE_PANEL}
)
@websocket_api.async_response
async def _ws_forget_shade(
    hass: HomeAssistant,
    connection: websocket_api.ActiveConnection,
    msg: dict[str, Any],
) -> None:
    """Learn the shading of a panel from the start."""
    if (found := _unit(hass, connection, msg)) is None:
        return
    entry, unit = found
    await entry.runtime_data.coordinator.async_forget_shade(unit)
    connection.send_result(msg["id"])
    async_announce(hass)
