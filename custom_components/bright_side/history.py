"""The history of the plant: its store and the command that reads it (ADR-0014).

Kept for every local day is what the forecast said the evening before, hour by
hour. It has a store of its own beside the learned data and the arrangement, so
none of them overwrites another.
"""

from __future__ import annotations

import logging
from collections.abc import Sequence
from datetime import date, timedelta
from typing import TYPE_CHECKING, Any

import voluptuous as vol
from homeassistant.components import websocket_api
from homeassistant.core import HomeAssistant, callback
from homeassistant.helpers import config_validation as cv
from homeassistant.helpers.storage import Store
from homeassistant.util import dt as dt_util

from .card import _units, loaded_entry
from .const import DOMAIN
from .engine.forecast import Step
from .engine.history import KEEP, History, evening_hours
from .engine.score import Day as ScoredDay

if TYPE_CHECKING:
    from .coordinator import IntegrationConfigEntry

_LOGGER = logging.getLogger(__name__)

STORAGE_VERSION = 1
# The file of a large plant has 500 KB, and the forecast changes every hour.
SAVE_DELAY = timedelta(hours=1)


def _store(hass: HomeAssistant, entry_id: str) -> Store[dict[str, Any]]:
    return Store(hass, STORAGE_VERSION, f"{DOMAIN}.{entry_id}.history")


class PlantHistory:
    """Keeps the history of one plant on disk."""

    def __init__(self, hass: HomeAssistant, entry: IntegrationConfigEntry) -> None:
        self._hass = hass
        self._store = _store(hass, entry.entry_id)
        self.days = History()
        # Whether anything changed since the start, and whether a write is due.
        self._changed = False
        self._save_due = False
        self._closed = False
        # Also called when the setup fails. Without it the write that is due
        # would come an hour later, over the file of the next attempt.
        entry.async_on_unload(self._async_close)

    async def async_load(self) -> None:
        """Read the file; one that cannot be read must not stop the plant."""
        try:
            stored = await self._store.async_load()
            if stored is None:
                return
            self.days, damaged = await self._hass.async_add_executor_job(
                History.from_dict, stored
            )
        except Exception:
            # Neither the error nor the content: users attach logs to issues.
            _LOGGER.warning("Stored history not readable, it starts empty")
            return
        if damaged:
            _LOGGER.warning("Stored history: %d damaged days left out", damaged)

    @callback
    def async_predict(self, steps: Sequence[Step], today: date) -> None:
        """Keep the forecast of tomorrow; the last one before midnight counts."""
        tomorrow = today + timedelta(days=1)
        config = self._hass.config
        hours = evening_hours(
            steps,
            dt_util.start_of_local_day(tomorrow),
            dt_util.start_of_local_day(tomorrow + timedelta(days=1)),
            config.latitude,
            config.longitude,
        )
        if hours is not None and self.days.predict(
            tomorrow.isoformat(), hours, today.isoformat()
        ):
            self._async_schedule_save()

    @callback
    def _async_schedule_save(self) -> None:
        """Write in an hour, with everything that changes until then.

        Not asked again while a write is due: ``async_delay_save`` starts over
        with every call. It also writes when Home Assistant stops.
        """
        self._changed = True
        if self._save_due or self._closed:
            return
        self._save_due = True
        self._store.async_delay_save(self._data_to_save, SAVE_DELAY.total_seconds())

    @callback
    def _data_to_save(self) -> dict[str, Any]:
        self._save_due = False
        return self.days.as_dict()

    async def _async_close(self) -> None:
        """Write what is not written yet; nothing is written after this.

        Also after everything was written: that write may still be running, and
        the next setup would read half a file.
        """
        self._closed = True
        if self._changed:
            await self._store.async_save(self._data_to_save())


async def async_remove(hass: HomeAssistant, entry_id: str) -> None:
    """Delete the history of an entry that is removed."""
    await _store(hass, entry_id).async_remove()


@callback
def async_register(hass: HomeAssistant) -> None:
    """Answer the command, once per Home Assistant run."""
    websocket_api.async_register_command(hass, _ws_history)


def _promised(day: ScoredDay | None) -> int | None:
    """The forecast of the plant as the hit rate keeps it, in Wh (ADR-0009)."""
    if day is None:
        return None
    known = [forecast for forecast, _ in day.surfaces.values() if forecast is not None]
    return round(sum(known)) if known else None


@callback
@websocket_api.websocket_command(
    {
        vol.Required("type"): f"{DOMAIN}/history",
        vol.Optional("entry_id"): cv.string,
        vol.Optional("start"): cv.date,
        vol.Optional("end"): cv.date,
    }
)
def _ws_history(
    hass: HomeAssistant,
    connection: websocket_api.ActiveConnection,
    msg: dict[str, Any],
) -> None:
    """Forecast and measured energy of a period of local days, in Wh.

    Both ends belong to it. Without ``end`` it lasts until today, without
    ``start`` it is that one day, and a single day comes with its hours.
    """
    if (entry := loaded_entry(hass, connection, msg)) is None:
        return
    end = msg.get("end", dt_util.now().date())
    start = msg.get("start", end)
    if not 0 <= (end - start).days < KEEP:
        connection.send_error(
            msg["id"],
            websocket_api.ERR_INVALID_FORMAT,
            f"Expected a period of 1 to {KEEP} days",
        )
        return
    history = entry.runtime_data.history.days
    # Days from before the history have the sum of their surfaces at least.
    scored = entry.runtime_data.coordinator.scorecard.days
    firsts = [day for day, value in scored.items() if _promised(value) is not None]
    if history.first is not None:
        firsts.append(history.first)

    dates = [start + timedelta(days=n) for n in range((end - start).days + 1)]
    period = {day: history.day(day) for day in map(date.isoformat, dates)}
    sums: dict[str, list[int]] = {}
    for value in period.values():
        for unit, wh in value.panels.items():
            total = sums.setdefault(unit, [0, 0])
            total[0] += wh
            total[1] += 1
    result: dict[str, Any] = {
        "first": min(firsts, default=None),
        "days": [
            {
                "day": day,
                "measured": value.measured,
                "forecast": (
                    _promised(scored.get(day))
                    if value.forecast is None
                    else sum(value.forecast)
                ),
                "recalculated": value.recalculated,
            }
            for day, value in period.items()
        ],
        "panels": [
            {
                "surface": surface,
                "panel": label,
                "wh": sums[unit][0],
                "days": sums[unit][1],
            }
            for (surface, label), unit in _units(entry).items()
            if unit in sums
        ],
    }
    if start == end:
        result["hours"] = {"forecast": period[start.isoformat()].forecast}
    connection.send_result(msg["id"], result)
