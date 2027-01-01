"""The page in the sidebar: showing it, and what only it asks for (ADR-0012).

The page (``frontend/bright-side-page.js``) is built on the card and asks the
same commands (``card.py``). Here are the switch that shows it, the state of
the inputs, the days behind the hit rate and the arrangement of the house.
Everybody may read; changing something is for administrators.
"""

from __future__ import annotations

import logging
from collections.abc import Iterator
from contextlib import contextmanager
from typing import Any

import voluptuous as vol
from homeassistant.components import frontend, panel_custom, websocket_api
from homeassistant.core import HomeAssistant, callback
from homeassistant.helpers import config_validation as cv
from homeassistant.util import dt as dt_util
from homeassistant.util.hass_dict import HassKey

from .arrangement import SCHEMA, UnknownSurface
from .card import CARD_URL, async_announce, loaded_entry
from .const import CONF_NO_HUMOUR, CONF_SIDEBAR, CONF_STATION, DOMAIN
from .coordinator import IntegrationConfigEntry
from .engine.score import WINDOW

_LOGGER = logging.getLogger(__name__)

PAGE_PATH = "bright-side"
PAGE_FILENAME = "bright-side-page.js"
PAGE_ELEMENT = "bright-side-page"
PAGE_ICON = "mdi:solar-power-variant"

# The entries that want the page; it is there while there is one.
_WANTED: HassKey[set[str]] = HassKey(f"{DOMAIN}_page_wanted")
# Whether the page is in the sidebar, and how many entries are about to return.
_SHOWN: HassKey[bool] = HassKey(f"{DOMAIN}_page_shown")
_RELOADS: HassKey[int] = HassKey(f"{DOMAIN}_page_reloads")


@callback
def async_register(hass: HomeAssistant) -> None:
    """Answer the commands of the page, once per Home Assistant run."""
    for command in (_ws_page, _ws_score, _ws_set_arrangement):
        websocket_api.async_register_command(hass, command)


async def async_show(hass: HomeAssistant, entry: IntegrationConfigEntry) -> None:
    """Show the page until the entry is unloaded, if its options say so."""
    if not entry.options.get(CONF_SIDEBAR, False):
        return
    wanted = hass.data.setdefault(_WANTED, set())
    if not hass.data.get(_SHOWN):
        try:
            # The module is next to the card, so both share the modules below
            # them; it is fetched only when somebody opens the page.
            await panel_custom.async_register_panel(
                hass,
                frontend_url_path=PAGE_PATH,
                webcomponent_name=PAGE_ELEMENT,
                sidebar_title="Bright Side",
                sidebar_icon=PAGE_ICON,
                module_url=f"{hass.data[CARD_URL].rpartition('/')[0]}/{PAGE_FILENAME}",
            )
        except ValueError:
            # A dashboard may have taken the address. That is no reason to
            # stop measuring.
            _LOGGER.warning(
                "Not shown in the sidebar: the address /%s is taken", PAGE_PATH
            )
            return
        hass.data[_SHOWN] = True
    wanted.add(entry.entry_id)

    @callback
    def hide() -> None:
        wanted.discard(entry.entry_id)
        _tidy(hass)

    entry.async_on_unload(hide)


@callback
def _tidy(hass: HomeAssistant) -> None:
    """Take the page away when nobody wants it and nobody is about to."""
    if (
        hass.data.get(_SHOWN)
        and not hass.data.get(_WANTED)
        and not hass.data.get(_RELOADS)
    ):
        hass.data[_SHOWN] = False
        frontend.async_remove_panel(hass, PAGE_PATH)


@contextmanager
def kept(hass: HomeAssistant) -> Iterator[None]:
    """Keep the page while an entry reloads.

    Adding a facade on the page reloads the entry. Without this the page would
    be gone for a moment, and Home Assistant would leave it, together with an
    arrangement that is not saved yet.
    """
    hass.data[_RELOADS] = hass.data.get(_RELOADS, 0) + 1
    try:
        yield
    finally:
        hass.data[_RELOADS] -= 1
        _tidy(hass)


@callback
@websocket_api.websocket_command(
    {vol.Required("type"): f"{DOMAIN}/page", vol.Optional("entry_id"): cv.string}
)
def _ws_page(
    hass: HomeAssistant,
    connection: websocket_api.ActiveConnection,
    msg: dict[str, Any],
) -> None:
    """Which plants there are, and whether the inputs of one deliver.

    Neither the weather entity nor the station is named: they are usually
    called after the place they stand for (ADR-0002).
    """
    if (entry := loaded_entry(hass, connection, msg)) is None:
        return
    coordinator = entry.runtime_data.coordinator
    data = coordinator.data
    wanted = hass.data.get(_WANTED, set())
    connection.send_result(
        msg["id"],
        {
            "plants": [
                {"entry_id": e.entry_id, "title": e.title}
                for e in hass.config_entries.async_loaded_entries(DOMAIN)
                if e.entry_id in wanted
            ],
            # Also for those who cannot read the options.
            "no_humour": entry.options.get(CONF_NO_HUMOUR, False),
            "forecast": (
                None
                if coordinator.forecast is None
                else {"source": coordinator.forecast.source, "age": data.forecast_age}
            ),
            "station": (
                {"reports": coordinator.station_reports}
                if entry.options.get(CONF_STATION)
                else None
            ),
        },
    )


@callback
@websocket_api.websocket_command(
    {vol.Required("type"): f"{DOMAIN}/score", vol.Optional("entry_id"): cv.string}
)
def _ws_score(
    hass: HomeAssistant,
    connection: websocket_api.ActiveConnection,
    msg: dict[str, Any],
) -> None:
    """How the forecast did on the last days, day by day (ADR-0009)."""
    if (entry := loaded_entry(hass, connection, msg)) is None:
        return
    coordinator = entry.runtime_data.coordinator
    days: list[dict[str, Any]] = []
    error = bias = None
    if coordinator.forecast is not None:
        today = dt_util.now().date().isoformat()
        plant = coordinator.scorecard.score(today).plant
        error, bias = plant.window, plant.bias
        for day, left_out, pair in coordinator.scorecard.recent(today):
            forecast, measured = pair or (None, None)
            days.append(
                {
                    "day": day,
                    "left_out": left_out,
                    "forecast": None if forecast is None else round(forecast / 1000, 2),
                    "measured": None if measured is None else round(measured / 1000, 2),
                }
            )
    connection.send_result(
        msg["id"],
        {
            "window": WINDOW,
            "days": days,
            "error": None if error is None else round(error, 3),
            "bias": None if bias is None else round(bias, 3),
        },
    )


@websocket_api.require_admin
@websocket_api.websocket_command(
    {
        vol.Required("type"): f"{DOMAIN}/arrangement/set",
        vol.Required("entry_id"): cv.string,
        vol.Required("arrangement"): SCHEMA,
    }
)
@websocket_api.async_response
async def _ws_set_arrangement(
    hass: HomeAssistant,
    connection: websocket_api.ActiveConnection,
    msg: dict[str, Any],
) -> None:
    """Store how the house is drawn; an empty arrangement is the automatic one."""
    if (entry := loaded_entry(hass, connection, msg)) is None:
        return
    try:
        stored = await entry.runtime_data.arrangement.async_set(msg["arrangement"])
    except UnknownSurface as err:
        connection.send_error(
            msg["id"], websocket_api.ERR_NOT_FOUND, f"No surface called {err}"
        )
        return
    connection.send_result(msg["id"], stored)
    async_announce(hass)
