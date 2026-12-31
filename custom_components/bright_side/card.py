"""The dashboard card: serving its files and telling it what the plant is.

The card (``frontend/``) reads states like any other. What it cannot read from
them is which panels belong together, which way they face and what their
entities are called; the ``bright_side/layout`` command answers that
(ADR-0011).
"""

from __future__ import annotations

from hashlib import sha256
from pathlib import Path
from typing import Any

import voluptuous as vol
from homeassistant.components import websocket_api
from homeassistant.components.http import StaticPathConfig
from homeassistant.config_entries import ConfigSubentry
from homeassistant.core import HomeAssistant, callback
from homeassistant.helpers import entity_registry as er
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
from .panels import PANEL_ENTITY, PANEL_ID, PANEL_LABEL, panels_of

CARD_FILENAME = "bright-side-card.js"
FRONTEND = Path(__file__).parent / "frontend"

CARD_URL: HassKey[str] = HassKey(f"{DOMAIN}_card_url")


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
    """Serve the card and answer its command, once per Home Assistant run."""
    folder = f"/{DOMAIN}/{await hass.async_add_executor_job(_fingerprint)}"
    await hass.http.async_register_static_paths(
        [StaticPathConfig(folder, str(FRONTEND), cache_headers=True)]
    )
    hass.data[CARD_URL] = f"{folder}/{CARD_FILENAME}"
    websocket_api.async_register_command(hass, _ws_layout)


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
        "irradiance": ids.get(f"{owner}_facade_irradiance"),
        "shade": ids.get(f"{owner}_shade"),
    }


@callback
@websocket_api.websocket_command({vol.Required("type"): f"{DOMAIN}/layout"})
def _ws_layout(
    hass: HomeAssistant,
    connection: websocket_api.ActiveConnection,
    msg: dict[str, Any],
) -> None:
    """Describe the plant to the card; no location, no readings."""
    entries = hass.config_entries.async_loaded_entries(DOMAIN)
    if not entries:
        connection.send_error(
            msg["id"], websocket_api.ERR_NOT_FOUND, "Bright Side is not set up"
        )
        return
    entry = entries[0]
    ids = _ids(hass, entry.entry_id)
    planes = list(entry.subentries.values())
    connection.send_result(
        msg["id"],
        {
            "surfaces": [
                _surface(s, ids) for s in planes if s.subentry_type == SUBENTRY_SURFACE
            ],
            "facades": [
                _facade(s, ids) for s in planes if s.subentry_type == SUBENTRY_FACADE
            ],
        },
    )
