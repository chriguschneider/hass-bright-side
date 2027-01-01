"""The history of the plant: its store and the commands around it (ADR-0014).

Kept for every local day is what the forecast said the evening before, hour by
hour, and what every panel delivered. It has a store of its own beside the
learned data and the arrangement, so none of them overwrites another.

The energies come from the hourly statistics of Home Assistant. The last days
are read every night and after a start, older ones when an administrator asks.
"""

from __future__ import annotations

import asyncio
import logging
from collections.abc import Iterator, Mapping, Sequence
from dataclasses import asdict, dataclass
from datetime import UTC, date, datetime, timedelta, tzinfo
from itertools import groupby
from typing import TYPE_CHECKING, Any

import voluptuous as vol
from homeassistant.components import websocket_api
from homeassistant.core import CALLBACK_TYPE, HassJob, HomeAssistant, callback
from homeassistant.helpers import config_validation as cv
from homeassistant.helpers.event import async_track_point_in_utc_time
from homeassistant.helpers.recorder import get_instance
from homeassistant.helpers.start import async_at_started
from homeassistant.helpers.storage import Store
from homeassistant.util import dt as dt_util

from .card import _units, loaded_entry
from .const import CONF_POWER, DOMAIN, SUBENTRY_SURFACE
from .engine.forecast import Step
from .engine.history import KEEP, History, evening_hours, measured_days
from .engine.score import Day as ScoredDay
from .panels import PANEL_ENTITY, PANEL_ID, panels_of

if TYPE_CHECKING:
    from .coordinator import IntegrationConfigEntry

_LOGGER = logging.getLogger(__name__)

STORAGE_VERSION = 1
# The file of a large plant has 500 KB, and the forecast changes every hour.
SAVE_DELAY = timedelta(hours=1)

# Days that are read without being asked for.
RECENT = 35
# After the end of the last hour of a day; its mean is there within a minute.
READ_DELAY = timedelta(minutes=30)
# Days per query: a month of 60 panels has 43 000 rows.
QUERY_DAYS = 7
# For the recorder to catch up after a pause, before the days are read.
CATCH_UP = timedelta(hours=1)


def _store(hass: HomeAssistant, entry_id: str) -> Store[dict[str, Any]]:
    return Store(hass, STORAGE_VERSION, f"{DOMAIN}.{entry_id}.history")


def _sensors(entry: IntegrationConfigEntry) -> dict[str, str]:
    """The power sensor of every panel; a surface with one sensor is one panel."""
    sensors: dict[str, str] = {}
    for owner, subentry in entry.subentries.items():
        if subentry.subentry_type != SUBENTRY_SURFACE:
            continue
        panels = panels_of(subentry.data)
        sensors |= {p[PANEL_ID]: p[PANEL_ENTITY] for p in panels}
        if not panels and (power := subentry.data.get(CONF_POWER)):
            sensors[owner] = power
    return sensors


def _readable(day: date) -> datetime:
    """When the statistics of a local day are complete.

    They are made for the hours of UTC. Where the clocks differ from it by half
    an hour, the last hour of a day ends half an hour after midnight.
    """
    end = dt_util.start_of_local_day(day + timedelta(days=1)).astimezone(UTC)
    hour = end.replace(minute=0, second=0, microsecond=0)
    if hour < end:
        hour += timedelta(hours=1)
    return hour + READ_DELAY


def _last_readable(now: datetime) -> date:
    """The last local day that is over and has all of its statistics."""
    day = dt_util.as_local(now).date() - timedelta(days=1)
    return day if _readable(day) <= now else day - timedelta(days=1)


def _spans(days: Sequence[date]) -> Iterator[tuple[date, date]]:
    """First and last of the days that follow each other, a few at a time."""
    days = sorted(days)
    first = 0
    for n in range(1, len(days) + 1):
        if (
            n == len(days)
            or n - first == QUERY_DAYS
            or days[n] - days[n - 1] > timedelta(days=1)
        ):
            yield days[first], days[n - 1]
            first = n


def _read(
    hass: HomeAssistant,
    start: datetime,
    end: datetime,
    sensors: Mapping[str, str],
    zone: tzinfo,
) -> dict[str, dict[str, int]]:
    """Energy of every panel by day; runs in the executor of the recorder."""
    # Here, so that nothing of the recorder is loaded where there is none.
    from homeassistant.components.recorder.statistics import statistics_during_period

    # Never the period "day": its mean leaves out the hours without a value, and
    # panels are silent at night.
    rows = statistics_during_period(
        hass, start, end, set(sensors.values()), "hour", {"power": "W"}, {"mean"}
    )
    return measured_days(rows, sensors, zone)


@dataclass
class Fetch:
    """How far the fetch of older days is."""

    running: bool = False
    # The month it is at, as 2026-06.
    month: str | None = None
    # Months it is through with, of how many.
    done: int = 0
    of: int = 0
    error: str | None = None
    # Whether it got through all of them; not when it was stopped.
    finished: bool = False


def _restored(stored: Mapping[str, Any], units: set[str]) -> tuple[History, int, bool]:
    """Read the file and retire the panels that were removed since."""
    history, damaged = History.from_dict(stored)
    return history, damaged, history.retire(units)


class PlantHistory:
    """Keeps the history of one plant on disk and fills it with the energies."""

    def __init__(self, hass: HomeAssistant, entry: IntegrationConfigEntry) -> None:
        self._hass = hass
        self._entry = entry
        self._store = _store(hass, entry.entry_id)
        self.days = History()
        # Whether anything changed since the start, and whether a write is due.
        self._changed = False
        self._save_due = False
        self._closed = False
        self.fetch = Fetch()
        self._stop_fetch = False
        # Home Assistant has started; nothing is read before.
        self._started = asyncio.Event()
        # One query at a time, also when the night falls into a fetch.
        self._reading = asyncio.Lock()
        self._next_read: CALLBACK_TYPE | None = None
        # Whether the current run of failures has been logged as a warning.
        self._warned = False
        # Also called when the setup fails. Without it the write that is due
        # would come an hour later, over the file of the next attempt.
        entry.async_on_unload(self._async_close)

    async def async_load(self) -> None:
        """Read the file; one that cannot be read must not stop the plant."""
        try:
            stored = await self._store.async_load()
            if stored is None:
                return
            units = set(_units(self._entry).values())
            self.days, damaged, retired = await self._hass.async_add_executor_job(
                _restored, stored, units
            )
        except Exception:
            # Neither the error nor the content: users attach logs to issues.
            _LOGGER.warning("Stored history not readable, it starts empty")
            return
        if damaged:
            _LOGGER.warning("Stored history: %d damaged days left out", damaged)
        if retired:
            self._async_schedule_save()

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
        if self._next_read is not None:
            self._next_read()
            self._next_read = None
        if self._changed:
            await self._store.async_save(self._data_to_save())

    # --- Energies from the statistics of Home Assistant ---------------------

    @property
    def available(self) -> bool:
        """Whether there are statistics to read at all."""
        return "recorder" in self._hass.config.components

    async def async_missing(self) -> list[str]:
        """Panels whose sensor has no statistics, and so no past.

        Nobody is accused while Home Assistant starts: a sensor that is not
        there yet looks the same.
        """
        if not self.available or not self._started.is_set():
            return []
        from homeassistant.components.recorder.statistics import (
            async_list_statistic_ids,
        )

        sensors = _sensors(self._entry)
        try:
            listed = await async_list_statistic_ids(self._hass, set(sensors.values()))
        except Exception as err:
            # The stored days can be shown all the same.
            self._log_failure(err)
            return []
        # A sensor that counts has sums, no means.
        known = {s["statistic_id"] for s in listed if s["mean_type"]}
        return [unit for unit, sensor in sensors.items() if sensor not in known]

    @callback
    def async_start(self) -> None:
        """Read the last days once Home Assistant has started, then every night."""
        self._entry.async_on_unload(
            async_at_started(self._hass, self._async_hass_started)
        )

    @callback
    def _async_hass_started(self, _hass: HomeAssistant) -> None:
        self._started.set()
        if self.available:
            self._async_read_recent()

    @callback
    def _async_read_recent(self, _now: datetime | None = None) -> None:
        """Read what is missing of the last days, and again when the next is over."""
        now = dt_util.utcnow()
        self._next_read = async_track_point_in_utc_time(
            self._hass,
            HassJob(self._async_read_recent, cancel_on_shutdown=True),
            _readable(_last_readable(now) + timedelta(days=1)),
        )
        self._entry.async_create_background_task(
            self._hass, self._async_recent(), f"{DOMAIN} history"
        )

    async def _async_recent(self) -> None:
        try:
            await self._async_caught_up()
            last = _last_readable(dt_util.utcnow())
            await self._async_read([last - timedelta(days=n) for n in range(RECENT)])
        except Exception as err:
            self._log_failure(err)

    async def _async_caught_up(self) -> None:
        """Wait until the recorder has made the statistics of the time before.

        After a pause it makes up for the missing ones once Home Assistant has
        started. A day read before that would lack hours, and stay that way.
        """
        recorder = get_instance(self._hass)
        async with asyncio.timeout(CATCH_UP.total_seconds()):
            await recorder.async_recorder_ready.wait()
            await recorder.async_block_till_done()

    async def _async_read(self, days: Sequence[date]) -> bool:
        """Read those of the days that are missing; whether that brought any."""
        changed = False
        async with self._reading:
            missing = [
                day for day in days if self.days.day(day.isoformat()).measured is None
            ]
            for first, last in _spans(missing):
                read = await get_instance(self._hass).async_add_executor_job(
                    _read,
                    self._hass,
                    dt_util.start_of_local_day(first),
                    dt_util.start_of_local_day(last + timedelta(days=1)),
                    _sensors(self._entry),
                    dt_util.get_default_time_zone(),
                )
                if self._closed:
                    return False
                today = dt_util.now().date().isoformat()
                for day, panels in read.items():
                    if self.days.measure(day, panels, today):
                        changed = True
                        self._async_schedule_save()
        self._warned = False
        return changed

    def _log_failure(self, err: Exception) -> None:
        """Say once that reading fails, without what a foreign error may carry."""
        log = _LOGGER.debug if self._warned else _LOGGER.warning
        self._warned = True
        log("Statistics of the panels not read: %s", type(err).__name__)

    @callback
    def async_fetch(self) -> None:
        """Fetch the older days; one that runs already goes on, also after a stop."""
        self._stop_fetch = False
        if self.fetch.running:
            return
        self.fetch = Fetch(running=True)
        self._entry.async_create_background_task(
            self._hass, self._async_fetch(self.fetch), f"{DOMAIN} history fetch"
        )

    @callback
    def async_stop_fetch(self) -> None:
        """End the fetch after the month it is in."""
        self._stop_fetch = True

    async def _async_fetch(self, fetch: Fetch) -> None:
        """Read month by month, the newest first, and save after every one."""
        try:
            await self._started.wait()
            await self._async_caught_up()
            last = _last_readable(dt_util.utcnow())
            first = date(dt_util.now().year - 2, 1, 1)
            days = [last - timedelta(days=n) for n in range((last - first).days + 1)]
            months = [
                (month, list(group))
                for month, group in groupby(days, lambda day: f"{day:%Y-%m}")
            ]
            fetch.of = len(months)
            for month, group in months:
                if self._stop_fetch:
                    return
                fetch.month = month
                if await self._async_read(group):
                    await self._async_save_now()
                fetch.done += 1
            fetch.finished = True
        except Exception as err:
            fetch.error = "unknown"
            self._log_failure(err)
        finally:
            fetch.running = False
            fetch.month = None

    async def _async_save_now(self) -> None:
        """Write without waiting for the hour.

        Shielded: a write that is cut off goes on in its thread without holding
        the lock of the store, and could end after the last one on unload.
        """
        await asyncio.shield(
            self._hass.async_create_task(self._store.async_save(self._data_to_save()))
        )


async def async_remove(hass: HomeAssistant, entry_id: str) -> None:
    """Delete the history of an entry that is removed."""
    await _store(hass, entry_id).async_remove()


@callback
def async_register(hass: HomeAssistant) -> None:
    """Answer the commands, once per Home Assistant run."""
    websocket_api.async_register_command(hass, _ws_history)
    websocket_api.async_register_command(hass, _ws_fetch)


def _promised(day: ScoredDay | None) -> int | None:
    """The forecast of the plant as the hit rate keeps it, in Wh (ADR-0009)."""
    if day is None:
        return None
    known = [forecast for forecast, _ in day.surfaces.values() if forecast is not None]
    return round(sum(known)) if known else None


@websocket_api.websocket_command(
    {
        vol.Required("type"): f"{DOMAIN}/history",
        vol.Optional("entry_id"): cv.string,
        vol.Optional("start"): cv.date,
        vol.Optional("end"): cv.date,
    }
)
@websocket_api.async_response
async def _ws_history(
    hass: HomeAssistant,
    connection: websocket_api.ActiveConnection,
    msg: dict[str, Any],
) -> None:
    """Forecast and measured energy of a period of local days, in Wh.

    Both ends belong to it. Without ``end`` it lasts until today, without
    ``start`` it is that one day, and a single day comes with its hours.
    ``statistics`` says whether there are any to read, and which panels have
    none.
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
    plant_history = entry.runtime_data.history
    history = plant_history.days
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
    result["statistics"] = {
        "available": plant_history.available,
        "missing": await plant_history.async_missing(),
    }
    result["fetch"] = asdict(plant_history.fetch)
    connection.send_result(msg["id"], result)


@websocket_api.require_admin
@websocket_api.websocket_command(
    {
        vol.Required("type"): f"{DOMAIN}/history/fetch",
        vol.Required("entry_id"): cv.string,
        # Old weather forecasts as well; nothing fetches them yet.
        vol.Optional("forecasts", default=False): bool,
        vol.Optional("stop", default=False): bool,
    }
)
@callback
def _ws_fetch(
    hass: HomeAssistant,
    connection: websocket_api.ActiveConnection,
    msg: dict[str, Any],
) -> None:
    """Fetch the days before the last ones, or stop that; answers how far it is."""
    if (entry := loaded_entry(hass, connection, msg)) is None:
        return
    history = entry.runtime_data.history
    if msg["stop"]:
        history.async_stop_fetch()
    elif history.available:
        history.async_fetch()
    else:
        connection.send_error(
            msg["id"], "no_recorder", "Home Assistant keeps no statistics"
        )
        return
    connection.send_result(msg["id"], asdict(history.fetch))
