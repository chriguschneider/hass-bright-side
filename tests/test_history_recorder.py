"""What fills the history: invented statistics and old forecasts (no network).

A module of its own, like ``test_forecast_recorder.py``: the recorder must start
before ``hass``.
"""

from __future__ import annotations

import asyncio
import json
import threading
from collections.abc import AsyncIterator, Callable, Iterator
from contextlib import asynccontextmanager
from datetime import UTC, date, datetime, timedelta
from typing import Any
from unittest.mock import AsyncMock, MagicMock, patch

import pytest
from freezegun.api import FrozenDateTimeFactory
from homeassistant.components.recorder import Recorder, statistics
from homeassistant.components.recorder.models import StatisticMeanType
from homeassistant.config_entries import ConfigEntryState, ConfigSubentryDataWithId
from homeassistant.const import EVENT_HOMEASSISTANT_STARTED
from homeassistant.core import CoreState, HomeAssistant
from homeassistant.util import dt as dt_util
from pytest_homeassistant_custom_component.common import (
    MockConfigEntry,
    async_fire_time_changed,
)
from pytest_homeassistant_custom_component.components.recorder.common import (
    async_wait_recording_done,
)
from pytest_homeassistant_custom_component.typing import WebSocketGenerator

from custom_components.bright_side import history as module
from custom_components.bright_side.const import (
    CONF_FORECAST_SOURCE,
    DOMAIN,
    SOURCE_METEOSWISS,
    SOURCE_OPEN_METEO,
)
from custom_components.bright_side.coordinator import IntegrationCoordinator
from custom_components.bright_side.engine.history import Day, History
from custom_components.bright_side.engine.score import Day as ScoredDay
from custom_components.bright_side.engine.shade_history import PastHour, ShadeHistory
from custom_components.bright_side.engine.shading import ShadingMap
from custom_components.bright_side.history import (
    QUERY_DAYS,
    _last_readable,
    _readable,
    _spans,
    _utc_days,
)

from .conftest import PANELS, WALL, shine, surface_data
from .synthetic import LATITUDE, LONGITUDE, NIGHT, NOON, sun
from .test_engine_shade_history import TREE, past_hour
from .test_forecast_sensors import sky
from .test_source_open_meteo_past import DIFFUSE, GLOBAL, NOT_COVERED

KEY = f"{DOMAIN}.greenwich.history"
MINUTE = timedelta(minutes=1)
ONE_DAY = timedelta(days=1)
TODAY = date(2026, 6, 21)
YESTERDAY = TODAY - ONE_DAY
# Local midnight in London is 23:00 UTC in June.
MIDNIGHT = datetime(2026, 6, 21, 23, tzinfo=UTC)
BACK, FRONT = "sensor.back_power", "sensor.wall_power"
# What every sensor delivers from 9 to 17 local time, in W.
WATTS = {sensor: 100 + n for n, sensor in enumerate(PANELS)} | {BACK: 300, FRONT: 50}
DAY_WH = {
    **{panel: 8 * WATTS[panel] for panel in PANELS},
    "back": 8 * WATTS[BACK],
    "wall": 8 * WATTS[FRONT],
}


@pytest.fixture(autouse=True)
def auto_enable_custom_integrations(recorder_mock, enable_custom_integrations):
    """Start the recorder, then load custom_components/ from this repo."""
    return


@pytest.fixture(autouse=True)
async def london(
    hass: HomeAssistant, freezer: FrozenDateTimeFactory
) -> AsyncIterator[None]:
    """A summer day at the observatory; the plants go while the clock stands.

    Once it runs again, half a year may pass at once. Every timer is due then
    and would query a recorder that is being taken away.
    """
    await hass.config.async_set_time_zone("Europe/London")
    freezer.move_to(NOON)
    yield
    for entry in hass.config_entries.async_loaded_entries(DOMAIN):
        await hass.config_entries.async_unload(entry.entry_id)


@pytest.fixture
def query() -> Iterator[MagicMock]:
    """The query of Home Assistant, watched."""
    real = statistics.statistics_during_period
    with patch.object(statistics, "statistics_during_period", side_effect=real) as spy:
        yield spy


async def record(
    hass: HomeAssistant,
    first: date,
    last: date,
    sensors: dict[str, float] = WATTS,
    unit: str = "W",
    hours: range | None = range(9, 17),
) -> None:
    """Hourly means of both days and all between; silent at night.

    Without ``hours`` the sensors report around the clock.
    """
    starts = []
    start = dt_util.start_of_local_day(first).astimezone(UTC)
    # The statistics are made for whole hours of UTC.
    start = start.replace(minute=0)
    while start < dt_util.start_of_local_day(last + ONE_DAY):
        if hours is None or dt_util.as_local(start).hour in hours:
            starts.append(start)
        start += timedelta(hours=1)
    for sensor, watts in sensors.items():
        keep(hass, sensor, dict.fromkeys(starts, watts), unit)
    await async_wait_recording_done(hass)


def keep(
    hass: HomeAssistant,
    sensor: str,
    means: dict[datetime, float],
    unit: str = "W",
    unit_class: str | None = "power",
    above: float = 0,
) -> None:
    """Import the hourly means of one sensor; its maximum is ``above`` them."""
    statistics.async_import_statistics(
        hass,
        {
            "source": "recorder",
            "statistic_id": sensor,
            "name": None,
            "unit_of_measurement": unit,
            "unit_class": unit_class,
            "mean_type": StatisticMeanType.ARITHMETIC,
            "has_sum": False,
        },
        [
            {"start": start, "mean": mean, "min": mean, "max": mean + above}
            for start, mean in means.items()
        ],
    )


async def settle(hass: HomeAssistant) -> None:
    await hass.async_block_till_done(wait_background_tasks=True)


async def set_up(hass: HomeAssistant, entry: MockConfigEntry) -> None:
    shine(hass, NOON, 700, 90)
    assert await hass.config_entries.async_setup(entry.entry_id)
    await settle(hass)


async def night(
    hass: HomeAssistant, freezer: FrozenDateTimeFactory, when: datetime
) -> None:
    freezer.move_to(when)
    async_fire_time_changed(hass, when)
    await settle(hass)


def day_of(entry: MockConfigEntry, day: date) -> Day:
    return entry.runtime_data.history.days.day(day.isoformat())


def measured(entry: MockConfigEntry) -> list[str]:
    """The days with a measured energy."""
    history = entry.runtime_data.history.days
    return [d for d in sorted(history.as_dict()["days"]) if history.day(d).panels]


def span(first: date, last: date) -> list[str]:
    days = (last - first).days + 1
    return [(first + timedelta(days=n)).isoformat() for n in range(days)]


def told(caplog: pytest.LogCaptureFixture) -> list[str]:
    return [
        r.getMessage() for r in caplog.records if r.name.startswith("custom_components")
    ]


# --- By itself --------------------------------------------------------------


async def test_the_last_35_days_fill_themselves_once(
    hass: HomeAssistant, config_entry: MockConfigEntry, query: MagicMock, hass_storage
) -> None:
    await record(hass, TODAY - timedelta(days=40), TODAY)
    first = TODAY - timedelta(days=35)
    there = (TODAY - timedelta(days=20)).isoformat()
    hass_storage[KEY] = {
        "version": 1,
        "minor_version": 1,
        "key": KEY,
        # One day is there, of another only the forecast.
        "data": {"units": ["back"], "days": {there: ";7", first.isoformat(): "9:5"}},
    }
    await set_up(hass, config_entry)
    # Today is not over.
    assert measured(config_entry) == span(first, YESTERDAY)
    assert day_of(config_entry, YESTERDAY) == Day(panels=DAY_WH)
    assert day_of(config_entry, first) == Day((0,) * 9 + (5,), DAY_WH)
    assert day_of(config_entry, date.fromisoformat(there)) == Day(panels={"back": 7})

    # Hour by hour, and never much at once.
    assert query.call_count > 35 // QUERY_DAYS
    for call in query.call_args_list:
        _, start, end, _, period, _, types = call.args
        assert period == "hour"
        assert types == {"mean"}
        assert end - start <= timedelta(days=QUERY_DAYS)

    query.reset_mock()
    before = config_entry.runtime_data.history.days.as_dict()
    assert await hass.config_entries.async_reload(config_entry.entry_id)
    await settle(hass)
    assert not query.called
    assert config_entry.runtime_data.history.days.as_dict() == before


async def test_every_night_the_day_that_ended(
    hass: HomeAssistant,
    config_entry: MockConfigEntry,
    freezer: FrozenDateTimeFactory,
    query: MagicMock,
    hass_storage,
) -> None:
    await set_up(hass, config_entry)
    await record(hass, TODAY, TODAY + ONE_DAY)
    await night(hass, freezer, MIDNIGHT + 29 * MINUTE)
    assert measured(config_entry) == []
    await night(hass, freezer, MIDNIGHT + 30 * MINUTE)
    assert measured(config_entry) == span(TODAY, TODAY)
    # Written like everything else, within the hour.
    assert KEY not in hass_storage
    await night(hass, freezer, MIDNIGHT + 95 * MINUTE)
    assert set(hass_storage[KEY]["data"]["days"]) == set(span(TODAY, TODAY))
    await night(hass, freezer, MIDNIGHT + ONE_DAY + 30 * MINUTE)
    assert measured(config_entry) == span(TODAY, TODAY + ONE_DAY)
    # And not any more once the entry is gone.
    assert await hass.config_entries.async_unload(config_entry.entry_id)
    query.reset_mock()
    await night(hass, freezer, MIDNIGHT + 2 * ONE_DAY + 30 * MINUTE)
    assert not query.called


async def test_a_start_right_after_midnight_waits_for_the_last_hour(
    hass: HomeAssistant, config_entry: MockConfigEntry, freezer: FrozenDateTimeFactory
) -> None:
    await record(hass, YESTERDAY, TODAY)
    freezer.move_to(MIDNIGHT + MINUTE)
    await set_up(hass, config_entry)
    assert measured(config_entry) == span(YESTERDAY, YESTERDAY)
    await night(hass, freezer, MIDNIGHT + 30 * MINUTE)
    assert measured(config_entry) == span(YESTERDAY, TODAY)


async def test_nothing_is_read_before_home_assistant_has_started(
    hass: HomeAssistant,
    config_entry: MockConfigEntry,
    query: MagicMock,
    hass_ws_client: WebSocketGenerator,
) -> None:
    """Neither by itself nor when somebody asks for it meanwhile."""
    await record(hass, date(2026, 3, 1), TODAY)
    hass.set_state(CoreState.starting)
    await set_up_while_starting(hass, config_entry)
    client = await hass_ws_client(hass)
    assert (await order(client))["result"]["running"]
    # Nor is a sensor accused that may only be late.
    assert (await ask(client))["statistics"] == {"available": True, "missing": []}
    assert not query.called
    assert measured(config_entry) == []

    hass.set_state(CoreState.running)
    hass.bus.async_fire(EVENT_HOMEASSISTANT_STARTED)
    await settle(hass)
    assert query.called
    assert measured(config_entry) == span(date(2026, 3, 1), YESTERDAY)


async def set_up_while_starting(hass: HomeAssistant, entry: MockConfigEntry) -> None:
    """The background tasks wait for the start, so nobody waits for them."""
    shine(hass, NOON, 700, 90)
    assert await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()


async def test_the_recorder_catches_up_first(
    hass: HomeAssistant,
    config_entry: MockConfigEntry,
    recorder_mock: Recorder,
    query: MagicMock,
) -> None:
    """A day read before the missing hours are made would lack them for good."""
    await record(hass, YESTERDAY, YESTERDAY, hours=range(9, 12))
    ready = asyncio.Event()
    with patch.object(recorder_mock, "async_recorder_ready", ready):
        await set_up_while_starting(hass, config_entry)
        assert not query.called
        await record(hass, YESTERDAY, YESTERDAY)
        ready.set()
        await settle(hass)
    assert day_of(config_entry, YESTERDAY).panels == DAY_WH


@pytest.mark.parametrize(
    ("day", "hours"),
    [(date(2026, 3, 29), 23), (date(2026, 10, 25), 25)],
)
async def test_the_day_on_which_the_clocks_change(
    hass: HomeAssistant,
    config_entry: MockConfigEntry,
    freezer: FrozenDateTimeFactory,
    day: date,
    hours: int,
) -> None:
    freezer.move_to(dt_util.start_of_local_day(day + ONE_DAY) + timedelta(hours=12))
    await record(hass, day - ONE_DAY, day + ONE_DAY, {BACK: 10}, hours=None)
    await set_up(hass, config_entry)
    assert day_of(config_entry, day).panels == {"back": 10 * hours}
    assert day_of(config_entry, day - ONE_DAY).panels == {"back": 240}


async def test_where_the_hours_begin_at_half_past(
    hass: HomeAssistant, config_entry: MockConfigEntry, freezer: FrozenDateTimeFactory
) -> None:
    """The hour over midnight belongs to the day it begins in, so it is waited for."""
    await hass.config.async_set_time_zone("Asia/Kolkata")
    await set_up(hass, config_entry)
    midnight = dt_util.start_of_local_day(TODAY + ONE_DAY)
    await record(hass, TODAY, TODAY, {BACK: 10}, hours=None)
    await night(hass, freezer, midnight + 59 * MINUTE)
    assert measured(config_entry) == []
    await night(hass, freezer, midnight + 60 * MINUTE)
    assert day_of(config_entry, TODAY).panels == {"back": 240}
    # One hour more was recorded: it began at 23:30 on the day before.
    assert day_of(config_entry, YESTERDAY).panels == {"back": 10}


@pytest.mark.parametrize(
    ("zone", "day", "readable"),
    [
        ("Europe/London", date(2026, 6, 21), "2026-06-22T00:30:00+01:00"),
        ("Europe/London", date(2026, 3, 28), "2026-03-29T00:30:00+00:00"),
        ("Europe/London", date(2026, 10, 25), "2026-10-26T00:30:00+00:00"),
        ("Asia/Kolkata", date(2026, 6, 21), "2026-06-22T01:00:00+05:30"),
        ("Asia/Kathmandu", date(2026, 6, 21), "2026-06-22T01:15:00+05:45"),
    ],
)
async def test_when_a_day_can_be_read(
    hass: HomeAssistant, zone: str, day: date, readable: str
) -> None:
    await hass.config.async_set_time_zone(zone)
    at = datetime.fromisoformat(readable)
    assert _readable(day) == at
    assert _last_readable(at) == day
    assert _last_readable(at - timedelta(seconds=1)) == day - ONE_DAY


def test_days_are_read_a_few_at_a_time() -> None:
    def days(*numbers: int) -> list[date]:
        return [YESTERDAY + timedelta(days=n) for n in numbers]

    def spans(*numbers: int) -> list[tuple[int, int]]:
        return [
            ((first - YESTERDAY).days, (last - YESTERDAY).days)
            for first, last in _spans(days(*numbers))
        ]

    assert spans() == []
    assert spans(3) == [(3, 3)]
    assert spans(5, 4, 2, 1) == [(1, 2), (4, 5)]
    assert spans(*range(16)) == [(0, 6), (7, 13), (14, 15)]
    assert spans(*range(7), 9) == [(0, 6), (9, 9)]


async def test_a_failed_query_is_told_once_and_tried_again(
    hass: HomeAssistant,
    config_entry: MockConfigEntry,
    freezer: FrozenDateTimeFactory,
    query: MagicMock,
    caplog: pytest.LogCaptureFixture,
) -> None:
    await record(hass, YESTERDAY, TODAY)
    working, query.side_effect = query.side_effect, OSError("secret-xyz")
    await set_up(hass, config_entry)
    await night(hass, freezer, MIDNIGHT + 30 * MINUTE)
    messages = [m for m in told(caplog) if "tatistics" in m]
    assert messages == ["Statistics of the panels not read: OSError"] * 2
    levels = [r.levelname for r in caplog.records if "panels not read" in r.message]
    assert levels == ["WARNING", "DEBUG"]
    assert "secret-xyz" not in "".join(told(caplog))
    query.side_effect = working
    await night(hass, freezer, MIDNIGHT + ONE_DAY + 30 * MINUTE)
    assert measured(config_entry) == span(YESTERDAY, TODAY)


# --- Sensors and panels -----------------------------------------------------


async def ask(client, **values: Any) -> dict[str, Any]:
    await client.send_json_auto_id({"type": f"{DOMAIN}/history", **values})
    return (await client.receive_json())["result"]


async def order(client, **values: Any) -> dict[str, Any]:
    await client.send_json_auto_id(
        {"type": f"{DOMAIN}/history/fetch", "entry_id": "greenwich", **values}
    )
    return await client.receive_json()


async def test_sensors_in_kw_and_without_statistics(
    hass: HomeAssistant,
    config_entry: MockConfigEntry,
    hass_ws_client: WebSocketGenerator,
) -> None:
    await record(hass, YESTERDAY, YESTERDAY, {PANELS[0]: 100})
    await record(hass, YESTERDAY, YESTERDAY, {FRONT: 0.05}, unit="kW")
    await set_up(hass, config_entry)
    # Installed a minute ago: the first statistics come within the hour.
    hass.states.async_set(
        PANELS[1], "1", {"unit_of_measurement": "W", "state_class": "measurement"}
    )
    day = YESTERDAY.isoformat()
    answer = await ask(await hass_ws_client(hass), start=day, end=day)
    assert answer["days"][0]["measured"] == 1200
    assert answer["panels"] == [
        {"surface": "roof", "panel": "1.1", "wh": 800, "days": 1},
        {"surface": "wall", "panel": None, "wh": 400, "days": 1},
    ]
    assert answer["statistics"]["available"]
    assert answer["statistics"]["missing"] == [*PANELS[2:], "back"]


async def test_stored_days_are_shown_without_the_database(
    hass: HomeAssistant,
    config_entry: MockConfigEntry,
    hass_ws_client: WebSocketGenerator,
) -> None:
    await record(hass, YESTERDAY, YESTERDAY)
    await set_up(hass, config_entry)
    day = YESTERDAY.isoformat()
    with patch.object(statistics, "async_list_statistic_ids", side_effect=OSError):
        answer = await ask(await hass_ws_client(hass), start=day, end=day)
    assert answer["days"][0]["measured"] == sum(DAY_WH.values())
    assert answer["statistics"] == {"available": True, "missing": []}


async def test_a_removed_panel_leaves_the_sum_of_the_plant(
    hass: HomeAssistant, config_entry: MockConfigEntry, hass_storage
) -> None:
    await record(hass, YESTERDAY - ONE_DAY, YESTERDAY)
    await set_up(hass, config_entry)
    roof = config_entry.subentries["roof"]
    hass.config_entries.async_update_subentry(
        config_entry, roof, data={**roof.data, "panels": roof.data["panels"][1:]}
    )
    await settle(hass)
    hass.config_entries.async_remove_subentry(config_entry, "back")
    await settle(hass)
    left = {u: wh for u, wh in DAY_WH.items() if u not in (PANELS[0], "back")}
    gone = DAY_WH[PANELS[0]] + DAY_WH["back"]
    for day in (YESTERDAY - ONE_DAY, YESTERDAY):
        assert day_of(config_entry, day) == Day(panels=left, other=gone)
        assert day_of(config_entry, day).measured == sum(DAY_WH.values())
    assert await hass.config_entries.async_unload(config_entry.entry_id)
    assert hass_storage[KEY]["data"]["units"] == list(left)


async def test_two_plants_side_by_side(
    hass: HomeAssistant, config_entry: MockConfigEntry
) -> None:
    other = MockConfigEntry(
        domain=DOMAIN,
        entry_id="second",
        title="Shed",
        data={},
        subentries_data=[
            ConfigSubentryDataWithId(
                subentry_id="shed",
                subentry_type="surface",
                title="Shed",
                unique_id=None,
                data=surface_data(WALL, power_entity="sensor.shed_power"),
            )
        ],
    )
    other.add_to_hass(hass)
    await record(hass, YESTERDAY, YESTERDAY)
    await record(hass, YESTERDAY - ONE_DAY, YESTERDAY, {"sensor.shed_power": 20})
    await set_up(hass, config_entry)
    assert other.state is ConfigEntryState.LOADED
    assert day_of(config_entry, YESTERDAY).panels == DAY_WH
    assert measured(config_entry) == span(YESTERDAY, YESTERDAY)
    assert measured(other) == span(YESTERDAY - ONE_DAY, YESTERDAY)
    assert day_of(other, YESTERDAY).panels == {"shed": 160}


# --- On request -------------------------------------------------------------


class Gate:
    """Holds every query until it is let through."""

    def __init__(self, hass: HomeAssistant, query: MagicMock) -> None:
        self._hass = hass
        self._real: Callable = query.side_effect
        self._arrived = threading.Semaphore(0)
        self._go = threading.Semaphore(0)
        # First days of the queries for the energies, and of those for the shade.
        self.starts: list[date] = []
        self.shade: list[date] = []
        query.side_effect = self._held

    def _held(self, *args: Any) -> Any:
        starts = self.shade if "max" in args[-1] else self.starts
        starts.append(dt_util.as_local(args[1]).date())
        self._arrived.release()
        assert self._go.acquire(timeout=10)
        return self._real(*args)

    async def arrived(self) -> None:
        """Wait until the next query is there."""
        assert await self._hass.async_add_executor_job(self._arrived.acquire, True, 10)

    def let(self, count: int = 1) -> None:
        self._go.release(count)


async def test_fetch_month_by_month(
    hass: HomeAssistant,
    config_entry: MockConfigEntry,
    query: MagicMock,
    hass_storage,
    hass_ws_client: WebSocketGenerator,
) -> None:
    """Stopped after a month, and resumed where it ended."""
    await record(hass, date(2025, 11, 10), TODAY)
    await set_up(hass, config_entry)
    client = await hass_ws_client(hass)
    assert (await ask(client))["fetch"] == {
        "running": False,
        "month": None,
        "done": 0,
        "of": 0,
        "error": None,
        "finished": False,
    }
    gate = Gate(hass, query)
    status = (await order(client))["result"]
    assert status["running"]
    # June is there, so the rest of May is the first one to read.
    await gate.arrived()
    status = (await ask(client))["fetch"]
    # From January two years before to June.
    assert (status["month"], status["done"], status["of"]) == ("2026-05", 1, 30)
    assert gate.starts == [date(2026, 5, 1)]
    # A second one starts nothing.
    assert (await order(client))["result"] == status
    gate.let()
    await gate.arrived()
    assert gate.starts[-1] == date(2026, 5, 8)
    # Stopped here, the month is still read to its end.
    assert (await order(client, stop=True))["result"]["running"]
    gate.let(10)
    await settle(hass)
    status = (await ask(client))["fetch"]
    assert status == {
        "running": False,
        "month": None,
        "done": 2,
        "of": 30,
        "error": None,
        "finished": False,
    }
    assert measured(config_entry) == span(date(2026, 5, 1), YESTERDAY)
    # Saved at once.
    stored = hass_storage[KEY]["data"]["days"]
    assert sorted(stored) == span(date(2026, 5, 1), YESTERDAY)

    gate.starts.clear()
    gate.let(1000)
    await order(client)
    await settle(hass)
    status = (await ask(client))["fetch"]
    # Once more for the shade, from November to June.
    assert (status["done"], status["of"], status["finished"]) == (38, 38, True)
    assert status["error"] is None
    assert gate.shade[0] == date(2025, 11, 10)
    assert gate.shade == sorted(gate.shade)
    assert gate.starts[0] == date(2026, 4, 1)
    assert measured(config_entry) == span(date(2025, 11, 10), YESTERDAY)
    assert min(gate.starts) == date(2024, 1, 1)
    assert sorted(hass_storage[KEY]["data"]["days"]) == measured(config_entry)


async def test_started_again_before_it_stopped(
    hass: HomeAssistant,
    config_entry: MockConfigEntry,
    query: MagicMock,
    hass_ws_client: WebSocketGenerator,
) -> None:
    await record(hass, date(2026, 3, 1), TODAY)
    await set_up(hass, config_entry)
    client = await hass_ws_client(hass)
    gate = Gate(hass, query)
    await order(client)
    await gate.arrived()
    await order(client, stop=True)
    await order(client)
    gate.let(1000)
    await settle(hass)
    assert (await ask(client))["fetch"]["finished"]
    assert len(gate.starts) == len(set(gate.starts))


async def test_unloaded_while_it_reads(
    hass: HomeAssistant,
    config_entry: MockConfigEntry,
    query: MagicMock,
    hass_storage,
    hass_ws_client: WebSocketGenerator,
) -> None:
    """What is read stays, nothing is written afterwards, and it can go on."""
    await record(hass, date(2026, 3, 1), TODAY)
    await set_up(hass, config_entry)
    client = await hass_ws_client(hass)
    gate = Gate(hass, query)
    await order(client)
    await gate.arrived()
    # The first half of May takes three queries.
    gate.let(3)
    for _ in range(3):
        await gate.arrived()
    # May is saved, the first week of April is being read.
    old = config_entry.runtime_data.history
    assert old.fetch.month == "2026-04"
    assert await hass.config_entries.async_unload(config_entry.entry_id)
    assert not old.fetch.running
    stored = hass_storage[KEY]["data"]
    assert sorted(stored["days"]) == span(date(2026, 5, 1), YESTERDAY)
    gate.let(1000)
    await settle(hass)
    assert hass_storage[KEY]["data"] == stored

    gate.starts.clear()
    assert await hass.config_entries.async_setup(config_entry.entry_id)
    await settle(hass)
    # It does not go on by itself.
    assert gate.starts == []
    await order(client)
    await settle(hass)
    assert gate.starts[0] == date(2026, 4, 1)
    assert measured(config_entry) == span(date(2026, 3, 1), YESTERDAY)


async def test_the_night_falls_into_a_fetch(
    hass: HomeAssistant,
    config_entry: MockConfigEntry,
    freezer: FrozenDateTimeFactory,
    query: MagicMock,
    hass_ws_client: WebSocketGenerator,
) -> None:
    """One query at a time, and every day once."""
    await record(hass, date(2026, 4, 1), TODAY)
    await set_up(hass, config_entry)
    client = await hass_ws_client(hass)
    gate = Gate(hass, query)
    await order(client)
    await gate.arrived()
    freezer.move_to(MIDNIGHT + 30 * MINUTE)
    async_fire_time_changed(hass, MIDNIGHT + 30 * MINUTE)
    await hass.async_block_till_done()
    assert len(gate.starts) == 1
    gate.let(1000)
    await settle(hass)
    assert measured(config_entry) == span(date(2026, 4, 1), TODAY)
    assert len(gate.starts) == len(set(gate.starts))


async def test_a_failed_month_ends_the_fetch(
    hass: HomeAssistant,
    config_entry: MockConfigEntry,
    query: MagicMock,
    hass_ws_client: WebSocketGenerator,
) -> None:
    await record(hass, date(2026, 3, 1), TODAY)
    await set_up(hass, config_entry)
    client = await hass_ws_client(hass)
    real = query.side_effect

    def broken(*args: Any) -> Any:
        if dt_util.as_local(args[1]).date() < date(2026, 5, 1):
            raise OSError("secret-xyz")
        return real(*args)

    query.side_effect = broken
    await order(client)
    await settle(hass)
    status = (await ask(client))["fetch"]
    assert (status["running"], status["error"]) == (False, "unknown")
    assert (status["done"], status["finished"]) == (2, False)
    assert measured(config_entry) == span(date(2026, 5, 1), YESTERDAY)
    query.side_effect = real
    await order(client)
    await settle(hass)
    status = (await ask(client))["fetch"]
    assert (status["error"], status["finished"]) == (None, True)
    assert measured(config_entry) == span(date(2026, 3, 1), YESTERDAY)


async def test_only_administrators_fetch(
    hass: HomeAssistant,
    config_entry: MockConfigEntry,
    hass_ws_client: WebSocketGenerator,
    hass_read_only_access_token: str,
) -> None:
    await set_up(hass, config_entry)
    client = await hass_ws_client(hass, hass_read_only_access_token)
    for values in ({}, {"stop": True}):
        assert (await order(client, **values))["error"]["code"] == "unauthorized"
    assert not config_entry.runtime_data.history.fetch.running
    client = await hass_ws_client(hass)
    answer = await order(client, entry_id="other")
    assert answer["error"]["code"] == "not_found"


# --- Old weather forecasts --------------------------------------------------


class Archive:
    """The host with the past forecasts, under an invented clear sky."""

    def __init__(self) -> None:
        self.asked: list[dict[str, str]] = []
        self.status = 200
        self.body: str | None = None
        self.exception: Exception | None = None
        # Ends of the hours without a value, and the only ones with light.
        self.nulls: set[datetime] = set()
        self.only: datetime | None = None
        # Called while a request is under way.
        self.meanwhile: Callable[[], None] = lambda: None

    @property
    def months(self) -> list[tuple[str, str]]:
        return [(p["start_date"], p["end_date"]) for p in self.asked]

    @asynccontextmanager
    async def get(self, url: str, params: dict[str, str], timeout: Any):
        assert url == "https://previous-runs-api.open-meteo.com/v1/forecast"
        self.asked.append(params)
        self.meanwhile()
        await asyncio.sleep(0)
        if self.exception is not None:
            raise self.exception
        yield self

    async def read(self) -> bytes:
        return (self.body or json.dumps(self._answer(self.asked[-1]))).encode()

    def _answer(self, params: dict[str, str]) -> dict[str, Any]:
        first, last = (
            datetime.fromisoformat(params[key]).replace(tzinfo=UTC)
            for key in ("start_date", "end_date")
        )
        hours = ((last - first).days + 1) * 24
        ends = [first + timedelta(hours=n) for n in range(hours)]
        light = []
        for end in ends:
            high = sun(end - timedelta(minutes=30)).elevation
            lit = high > 0 and self.only in (None, end)
            value = (round(8.0 * high + 60), 60) if lit else (0, 0)
            light.append((None, None) if end in self.nulls else value)
        return {
            "hourly_units": {"time": "unixtime", GLOBAL: "W/m²", DIFFUSE: "W/m²"},
            "hourly": {
                "time": [int(end.timestamp()) for end in ends],
                GLOBAL: [value[0] for value in light],
                DIFFUSE: [value[1] for value in light],
            },
        }


@pytest.fixture
def archive() -> Iterator[Archive]:
    """Every request of a past forecast lands here; the regular one is invented."""
    fake = Archive()
    with (
        patch.object(module, "async_get_clientsession", return_value=fake),
        patch(
            "custom_components.bright_side.sources.open_meteo.async_fetch",
            AsyncMock(return_value=sky(NIGHT, 4)),
        ),
    ):
        yield fake


def choose(
    hass: HomeAssistant, entry: MockConfigEntry, source: str = SOURCE_OPEN_METEO
) -> None:
    hass.config_entries.async_update_entry(
        entry, options={**entry.options, CONF_FORECAST_SOURCE: source}
    )


def recalculated(entry: MockConfigEntry) -> list[str]:
    history = entry.runtime_data.history.days
    return [d for d in sorted(history.as_dict()["days"]) if history.day(d).recalculated]


async def test_old_forecasts_month_by_month(
    hass: HomeAssistant,
    config_entry: MockConfigEntry,
    archive: Archive,
    hass_storage,
    hass_ws_client: WebSocketGenerator,
) -> None:
    first = date(2026, 4, 10)
    await record(hass, first, TODAY)
    choose(hass, config_entry)
    await set_up(hass, config_entry)
    client = await hass_ws_client(hass)
    # Neither by itself nor when somebody only wants the energies.
    await order(client)
    await settle(hass)
    assert measured(config_entry) == span(first, YESTERDAY)
    assert archive.asked == []

    assert (await order(client, forecasts=True))["result"]["running"]
    await settle(hass)
    # The newest month first and only up to the last day that is over.
    assert archive.months == [
        ("2026-06-01", "2026-06-20"),
        ("2026-05-01", "2026-05-31"),
        ("2026-04-01", "2026-04-30"),
    ]
    for params in archive.asked:
        assert {k: v for k, v in params.items() if not k.endswith("_date")} == {
            "latitude": "51.48",
            "longitude": "0.00",
            "hourly": f"{GLOBAL},{DIFFUSE}",
            "models": "best_match",
            "timezone": "UTC",
            "timeformat": "unixtime",
        }
    status = (await ask(client))["fetch"]
    assert status == {
        "running": False,
        "month": None,
        "done": 33,
        "of": 33,
        "error": None,
        "finished": True,
    }
    # Only days that were measured, and those keep their energies.
    assert recalculated(config_entry) == span(first, YESTERDAY)
    day = day_of(config_entry, YESTERDAY)
    assert day.panels == DAY_WH
    assert len(day.forecast) == 24
    answer = await ask(client, start=str(YESTERDAY), end=str(YESTERDAY))
    assert answer["hours"] == {"forecast": list(day.forecast)}
    assert answer["days"] == [
        {
            "day": str(YESTERDAY),
            "measured": sum(DAY_WH.values()),
            "forecast": sum(day.forecast),
            "recalculated": True,
        }
    ]
    assert sum(day.forecast) > 5000
    # Saved at once.
    stored = hass_storage[KEY]["data"]["days"]
    assert all(stored[day].endswith(";r") for day in span(first, YESTERDAY))

    # Complete months are not asked for again.
    await order(client, forecasts=True)
    await settle(hass)
    assert len(archive.asked) == 3
    assert (await ask(client))["fetch"]["finished"]


async def test_meteoswiss_has_a_model_and_a_beginning_of_its_own(
    hass: HomeAssistant,
    config_entry: MockConfigEntry,
    archive: Archive,
    hass_ws_client: WebSocketGenerator,
) -> None:
    await record(hass, date(2025, 6, 20), date(2025, 7, 10))
    choose(hass, config_entry, SOURCE_METEOSWISS)
    await set_up(hass, config_entry)
    await order(await hass_ws_client(hass), forecasts=True)
    await settle(hass)
    assert archive.months == [("2025-07-01", "2025-07-31")]
    assert archive.asked[0]["models"] == "meteoswiss_icon_ch2"
    assert recalculated(config_entry) == span(date(2025, 7, 4), date(2025, 7, 10))


async def test_without_a_source_nothing_is_asked(
    hass: HomeAssistant,
    config_entry: MockConfigEntry,
    archive: Archive,
    query: MagicMock,
    hass_ws_client: WebSocketGenerator,
) -> None:
    await record(hass, YESTERDAY, YESTERDAY)
    await set_up(hass, config_entry)
    query.reset_mock()
    client = await hass_ws_client(hass)
    answer = await order(client, forecasts=True)
    assert answer["error"]["code"] == "no_source"
    await settle(hass)
    assert not query.called
    assert archive.asked == []
    assert not config_entry.runtime_data.history.fetch.running


async def test_only_administrators_ask_for_old_forecasts(
    hass: HomeAssistant,
    config_entry: MockConfigEntry,
    archive: Archive,
    hass_ws_client: WebSocketGenerator,
    hass_read_only_access_token: str,
) -> None:
    await record(hass, YESTERDAY, YESTERDAY)
    choose(hass, config_entry)
    await set_up(hass, config_entry)
    client = await hass_ws_client(hass, hass_read_only_access_token)
    answer = await order(client, forecasts=True)
    assert answer["error"]["code"] == "unauthorized"
    await settle(hass)
    assert archive.asked == []


@pytest.mark.parametrize(
    ("day", "hours", "end", "lit"),
    [
        # 11 to 12 UTC is 12 to 13 in London in summer, and 11 to 12 in winter.
        (date(2026, 6, 10), 24, datetime(2026, 6, 10, 12, tzinfo=UTC), 12),
        (date(2026, 3, 28), 24, datetime(2026, 3, 28, 12, tzinfo=UTC), 11),
        # By the hours since midnight: one at night was skipped, or came twice.
        (date(2026, 3, 29), 23, datetime(2026, 3, 29, 12, tzinfo=UTC), 11),
        (date(2026, 10, 25), 25, datetime(2026, 10, 25, 12, tzinfo=UTC), 12),
    ],
)
async def test_the_light_lands_in_the_hour_that_ends_at_the_timestamp(
    hass: HomeAssistant,
    config_entry: MockConfigEntry,
    freezer: FrozenDateTimeFactory,
    archive: Archive,
    day: date,
    hours: int,
    end: datetime,
    lit: int,
) -> None:
    freezer.move_to(dt_util.start_of_local_day(day + ONE_DAY) + timedelta(hours=12))
    await record(hass, day, day)
    choose(hass, config_entry)
    await set_up(hass, config_entry)
    archive.only = end
    config_entry.runtime_data.history.async_fetch(True)
    await settle(hass)
    forecast = day_of(config_entry, day).forecast
    assert len(forecast) == hours
    assert [n for n, wh in enumerate(forecast) if wh] == [lit]


async def test_a_forecast_that_was_really_made_stays(
    hass: HomeAssistant,
    config_entry: MockConfigEntry,
    archive: Archive,
    hass_storage,
    hass_ws_client: WebSocketGenerator,
) -> None:
    """Also one of which only the hit rate knows the sum; it learns nothing."""
    first = TODAY - timedelta(days=30)
    await record(hass, first, TODAY)
    hass_storage[KEY] = {
        "version": 1,
        "minor_version": 1,
        "key": KEY,
        "data": {"units": [], "days": {YESTERDAY.isoformat(): "9:5"}},
    }
    choose(hass, config_entry)
    await set_up(hass, config_entry)
    coordinator = config_entry.runtime_data.coordinator
    scored = span(first, first + timedelta(days=24))
    for n, day in enumerate(scored):
        coordinator.scorecard._days[day] = ScoredDay(
            surfaces={s: (9000.0 + 100 * n, 8000.0) for s in ("roof", "back", "wall")}
        )

    async def judged() -> tuple[Any, ...]:
        coordinator._past = None
        await coordinator.async_refresh()
        energy = coordinator.data.forecast_energy
        return (
            coordinator.scorecard.as_dict(),
            coordinator.data.score,
            energy.today_cautious,
            energy.tomorrow_cautious,
            energy.hindsight,
        )

    before = await judged()
    assert before[1].days == 25
    assert before[3][None] is not None

    client = await hass_ws_client(hass)
    await order(client, forecasts=True)
    await settle(hass)
    assert day_of(config_entry, YESTERDAY) == Day((0,) * 9 + (5,), DAY_WH)
    assert recalculated(config_entry) == span(
        first + timedelta(days=25), YESTERDAY - ONE_DAY
    )
    answer = await ask(client, start=scored[0], end=scored[0])
    assert answer["days"][0]["forecast"] == 27000
    assert not answer["days"][0]["recalculated"]
    assert await judged() == before


async def test_a_gap_by_day_leaves_the_day_out_and_one_at_night_does_not(
    hass: HomeAssistant,
    config_entry: MockConfigEntry,
    archive: Archive,
    hass_ws_client: WebSocketGenerator,
) -> None:
    await record(hass, date(2026, 6, 1), TODAY)
    choose(hass, config_entry)
    await set_up(hass, config_entry)
    archive.nulls = {
        datetime(2026, 6, 5, 11, tzinfo=UTC),
        datetime(2026, 6, 7, 1, tzinfo=UTC),
    }
    client = await hass_ws_client(hass)
    await order(client, forecasts=True)
    await settle(hass)
    assert (await ask(client))["fetch"]["finished"]
    days = span(date(2026, 6, 1), YESTERDAY)
    assert recalculated(config_entry) == [d for d in days if d != "2026-06-05"]
    # It may be there the next time.
    archive.nulls = set()
    await order(client, forecasts=True)
    await settle(hass)
    assert recalculated(config_entry) == days


@pytest.mark.parametrize(
    ("trouble", "error"),
    [
        ({"exception": TimeoutError()}, "offline"),
        ({"status": 502, "body": "Bad gateway"}, "offline"),
        ({"status": 429, "body": "{}"}, "limit"),
        ({"status": 400, "body": NOT_COVERED}, "not_covered"),
        ({"status": 400, "body": '{"reason": "secret-xyz 51.48"}'}, "unknown"),
        ({"body": "{"}, "unknown"),
        ({"exception": OSError("secret-xyz 51.48")}, "unknown"),
    ],
)
async def test_a_failed_request_ends_the_run_and_the_next_goes_on(
    hass: HomeAssistant,
    config_entry: MockConfigEntry,
    archive: Archive,
    hass_ws_client: WebSocketGenerator,
    caplog: pytest.LogCaptureFixture,
    trouble: dict[str, Any],
    error: str,
) -> None:
    first = date(2026, 4, 10)
    await record(hass, first, TODAY)
    choose(hass, config_entry)
    await set_up(hass, config_entry)
    client = await hass_ws_client(hass)

    def break_in_may() -> None:
        if len(archive.asked) == 2:
            for name, value in trouble.items():
                setattr(archive, name, value)

    archive.meanwhile = break_in_may
    await order(client, forecasts=True)
    await settle(hass)
    status = (await ask(client))["fetch"]
    assert (status["running"], status["finished"]) == (False, False)
    assert (status["error"], status["done"], status["of"]) == (error, 34, 36)
    assert len(archive.asked) == 2
    # June stays, and all energies are there.
    assert recalculated(config_entry) == span(date(2026, 6, 1), YESTERDAY)
    assert measured(config_entry) == span(first, YESTERDAY)
    log = [m for m in told(caplog) if "orecast" in m]
    assert len(log) == 1
    assert log[0].startswith("Past forecasts not fetched: ")
    for secret in ("secret-xyz", "51.4", "latitude", "previous-runs-api"):
        assert secret not in caplog.text

    archive.meanwhile = lambda: None
    archive.status, archive.body, archive.exception = 200, None, None
    await order(client, forecasts=True)
    await settle(hass)
    assert archive.months[2:] == [
        ("2026-05-01", "2026-05-31"),
        ("2026-04-01", "2026-04-30"),
    ]
    status = (await ask(client))["fetch"]
    assert (status["error"], status["finished"]) == (None, True)
    assert recalculated(config_entry) == span(first, YESTERDAY)


async def test_stopped_while_it_asks(
    hass: HomeAssistant,
    config_entry: MockConfigEntry,
    archive: Archive,
    hass_ws_client: WebSocketGenerator,
) -> None:
    await record(hass, date(2026, 4, 10), TODAY)
    choose(hass, config_entry)
    await set_up(hass, config_entry)
    history = config_entry.runtime_data.history
    archive.meanwhile = history.async_stop_fetch
    client = await hass_ws_client(hass)
    await order(client, forecasts=True)
    await settle(hass)
    assert len(archive.asked) == 1
    # The month is still calculated to its end.
    assert recalculated(config_entry) == span(date(2026, 6, 1), YESTERDAY)
    status = (await ask(client))["fetch"]
    assert (status["running"], status["finished"]) == (False, False)
    assert (status["error"], status["done"]) == (None, 34)


async def test_the_last_call_decides_about_the_forecasts(
    hass: HomeAssistant,
    config_entry: MockConfigEntry,
    archive: Archive,
    query: MagicMock,
    hass_ws_client: WebSocketGenerator,
) -> None:
    """Also for a run that goes on."""
    await record(hass, date(2026, 4, 10), TODAY)
    choose(hass, config_entry)
    await set_up(hass, config_entry)
    client = await hass_ws_client(hass)
    gate = Gate(hass, query)
    await order(client)
    await gate.arrived()
    await order(client, forecasts=True)
    # Once the first month is there, somebody wants the energies only.
    archive.meanwhile = lambda: config_entry.runtime_data.history.async_fetch(False)
    gate.let(1000)
    await settle(hass)
    assert len(archive.asked) == 1
    status = (await ask(client))["fetch"]
    assert (status["done"], status["of"], status["finished"]) == (34, 34, True)


async def test_unloaded_while_it_calculates(
    hass: HomeAssistant,
    config_entry: MockConfigEntry,
    archive: Archive,
    hass_storage,
    hass_ws_client: WebSocketGenerator,
) -> None:
    """In the middle of a month: what is there is written, and it goes on there."""
    first = date(2026, 5, 20)
    await record(hass, first, TODAY)
    choose(hass, config_entry)
    await set_up(hass, config_entry)
    old = config_entry.runtime_data.history
    real, unloads = old.days.recalculate, []

    def third_day(*args: Any) -> bool:
        changed = real(*args)
        if len(recalculated(config_entry)) == 3:
            unloads.append(
                hass.async_create_task(
                    hass.config_entries.async_unload(config_entry.entry_id)
                )
            )
        return changed

    client = await hass_ws_client(hass)
    with patch.object(old.days, "recalculate", third_day):
        await order(client, forecasts=True)
        await settle(hass)
    assert await unloads[0]
    assert not old.fetch.running
    stored = hass_storage[KEY]["data"]["days"]
    there = [day for day, row in stored.items() if row.endswith(";r")]
    assert sorted(there) == span(YESTERDAY - 2 * ONE_DAY, YESTERDAY)
    assert len(archive.asked) == 1

    assert await hass.config_entries.async_setup(config_entry.entry_id)
    await settle(hass)
    # It does not go on by itself: the answer was for that one run.
    assert len(archive.asked) == 1
    assert recalculated(config_entry) == sorted(there)
    await order(client, forecasts=True)
    await settle(hass)
    assert archive.months[1:] == [
        ("2026-06-01", "2026-06-20"),
        ("2026-05-01", "2026-05-31"),
    ]
    assert recalculated(config_entry) == span(first, YESTERDAY)


async def test_the_loop_gets_its_turn_after_every_day(
    hass: HomeAssistant,
    config_entry: MockConfigEntry,
    archive: Archive,
    hass_ws_client: WebSocketGenerator,
) -> None:
    await record(hass, date(2026, 6, 1), TODAY)
    choose(hass, config_entry)
    await set_up(hass, config_entry)
    turns: list[str] = []
    real = module.evening_hours

    def one_day(*args: Any) -> Any:
        turns.append("day")
        hass.loop.call_soon(turns.append, "others")
        return real(*args)

    client = await hass_ws_client(hass)
    with patch.object(module, "evening_hours", one_day):
        await order(client, forecasts=True)
        await settle(hass)
    assert turns == ["day", "others"] * 20


@pytest.mark.parametrize(
    ("zone", "latitude", "longitude", "asked"),
    [
        ("Europe/London", LATITUDE, LONGITUDE, ("2026-06-01", "2026-06-30")),
        ("Europe/Berlin", 52.5, 13.4, ("2026-06-01", "2026-06-30")),
        ("Pacific/Auckland", -36.8, 174.8, ("2026-05-31", "2026-06-30")),
        ("America/Los_Angeles", 34.0, -118.2, ("2026-06-01", "2026-07-01")),
        # The sun does not set.
        ("Europe/Oslo", 71.0, 25.8, ("2026-05-31", "2026-06-30")),
    ],
)
async def test_a_local_month_in_days_of_utc(
    hass: HomeAssistant,
    zone: str,
    latitude: float,
    longitude: float,
    asked: tuple[str, str],
) -> None:
    """The dates of the month, unless a part of its daylight were missing."""
    await hass.config.async_set_time_zone(zone)
    days = _utc_days(date(2026, 6, 1), date(2026, 6, 30), latitude, longitude)
    assert tuple(map(str, days)) == asked


# --- Shade from the same statistics -----------------------------------------

STORE = f"{DOMAIN}.greenwich.shading"
SHADED = PANELS[0]
EVERYTHING = {*PANELS, "back", "wall"}
# Mid-morning in June: the tree of the invented past stands before the sun.
BEHIND = sun(datetime(2026, 6, 15, 8, 30, tzinfo=UTC))


async def sunshine(hass: HomeAssistant, first: date, last: date) -> None:
    """Clear days; a tree shades the first panel until the late morning."""
    start = datetime(first.year, first.month, first.day, tzinfo=UTC)
    hours = [
        past_hour(start + timedelta(hours=n))
        for n in range(24 * ((last - first).days + 1))
    ]
    hours = [hour for hour in hours if any(hour.readings.surfaces.values())]
    for n, sensor in enumerate(PANELS, 1):
        keep(hass, sensor, {h.start: h.readings.panels[f"p{n}"] for h in hours})
    for unit, sensor in (("back", BACK), ("wall", FRONT)):
        keep(hass, sensor, {h.start: h.readings.surfaces[unit] for h in hours})
    await async_wait_recording_done(hass)


def maps(entry: MockConfigEntry) -> dict[str, dict[str, Any]]:
    shading = entry.runtime_data.coordinator.plant.shading
    return {unit: shade.as_dict() for unit, shade in shading.items()}


def finished_days(entry: MockConfigEntry) -> dict[str, dict[str, list[float]]]:
    """What the maps hold without the running day, which every refresh adds to."""
    return {
        unit: {key: bin_["history"] for key, bin_ in shade.items() if bin_["history"]}
        for unit, shade in maps(entry).items()
    }


def taught(hass_storage: dict[str, Any]) -> set[str]:
    """The panels of which the file says that their past was learned."""
    return set(hass_storage.get(KEY, {"data": {}})["data"].get("shade", {}))


async def fetch_all(hass: HomeAssistant, entry: MockConfigEntry) -> None:
    entry.runtime_data.history.async_fetch(False)
    await settle(hass)
    fetch = entry.runtime_data.history.fetch
    assert (fetch.finished, fetch.error) == (True, None)
    assert fetch.done == fetch.of


async def forget(client, panel: str | None = "1.1", surface: str = "roof") -> None:
    await client.send_json_auto_id(
        {
            "type": f"{DOMAIN}/shading/forget",
            "entry_id": "greenwich",
            "surface": surface,
            "panel": panel,
        }
    )
    assert (await client.receive_json())["success"]


async def accept_shade(client, panel: str = "1.1", surface: str = "roof") -> None:
    await client.send_json_auto_id(
        {
            "type": f"{DOMAIN}/shading/accept",
            "entry_id": "greenwich",
            "surface": surface,
            "panel": panel,
        }
    )
    assert (await client.receive_json())["success"]


async def test_the_past_teaches_the_shade_once(
    hass: HomeAssistant,
    config_entry: MockConfigEntry,
    query: MagicMock,
    hass_storage,
    hass_ws_client: WebSocketGenerator,
) -> None:
    await sunshine(hass, date(2026, 5, 20), TODAY)
    await set_up(hass, config_entry)
    coordinator = config_entry.runtime_data.coordinator
    light, facades = coordinator.data.plant.light, coordinator.data.plant.facades
    # Nobody has asked for it yet.
    assert all(shade.known_bins == 0 for shade in coordinator.plant.shading.values())
    client = await hass_ws_client(hass)
    await client.send_json_auto_id({"type": f"{DOMAIN}/changes"})
    assert (await client.receive_json())["success"]

    with patch.object(
        ShadeHistory, "learn", autospec=True, side_effect=ShadeHistory.learn
    ) as learn:
        await fetch_all(hass, config_entry)
    assert learn.called
    # Open windows ask again.
    assert (await client.receive_json())["type"] == "event"
    shading = coordinator.plant.shading
    assert shading[SHADED].transmission(BEHIND) == pytest.approx(1 - TREE, abs=0.05)
    for unit in EVERYTHING - {SHADED}:
        assert max(shading[unit].blocked().values()) < 0.05, unit
    # Both files are written at once.
    assert hass_storage[STORE]["data"]["shading"] == maps(config_entry)
    assert taught(hass_storage) == EVERYTHING
    # The light does not see it.
    await coordinator.async_refresh()
    assert coordinator.data.plant.light == light
    assert coordinator.data.plant.facades == facades

    # A second run changes nothing and does not even read, also after a restart.
    query.reset_mock()
    for _ in range(2):
        before = maps(config_entry)
        assert before[SHADED]
        await fetch_all(hass, config_entry)
        assert maps(config_entry) == before
        assert await hass.config_entries.async_reload(config_entry.entry_id)
        await settle(hass)
    assert all("max" not in call.args[-1] for call in query.call_args_list)


async def test_it_calculates_beside_the_loop_and_in_the_order_of_time(
    hass: HomeAssistant, config_entry: MockConfigEntry
) -> None:
    await sunshine(hass, date(2026, 5, 20), TODAY)
    await set_up(hass, config_entry)
    threads, starts = set(), []
    real = ShadeHistory.learn

    def learn(self: ShadeHistory, hours: list[PastHour]) -> int:
        threads.add(threading.get_ident())
        starts.extend(hour.start for hour in hours)
        return real(self, hours)

    with patch.object(ShadeHistory, "learn", learn):
        await fetch_all(hass, config_entry)
    assert threads and threading.get_ident() not in threads
    assert starts == sorted(set(starts))


async def test_only_days_before_the_plant_was_created(
    hass: HomeAssistant, config_entry: MockConfigEntry
) -> None:
    """From then on it learned live, and the maps do not know which days."""
    await sunshine(hass, date(2026, 6, 1), TODAY)
    # Shortly after local midnight, which is still the day before in UTC.
    created = datetime(2026, 6, 9, 23, 30, tzinfo=UTC)
    object.__setattr__(config_entry, "created_at", created)
    await set_up(hass, config_entry)
    days = []
    real = ShadeHistory.learn

    def learn(self: ShadeHistory, hours: list[PastHour]) -> int:
        days.extend(hour.day for hour in hours)
        return real(self, hours)

    with patch.object(ShadeHistory, "learn", learn):
        await fetch_all(hass, config_entry)
    assert sorted(set(days)) == span(date(2026, 6, 1), date(2026, 6, 9))


async def test_what_is_learned_live_stays_also_during_a_run(
    hass: HomeAssistant,
    config_entry: MockConfigEntry,
    query: MagicMock,
    hass_storage,
) -> None:
    await sunshine(hass, date(2026, 5, 25), TODAY)
    await set_up(hass, config_entry)
    shading = config_entry.runtime_data.coordinator.plant.shading
    place = f"{int(BEHIND.azimuth // 10)}/{int(BEHIND.elevation // 6)}"
    shading[SHADED].learn(BEHIND, "2026-06-20", 0.9)
    gate = Gate(hass, query)
    config_entry.runtime_data.history.async_fetch(False)
    while not gate.shade:
        await gate.arrived()
        if not gate.shade:
            gate.let()
    # The shade is being read; the sun goes on shining meanwhile.
    shading[SHADED].learn(BEHIND, "2026-06-21", 0.8)
    shading[SHADED].learn(BEHIND, "2026-06-21", 0.6)
    gate.let(1000)
    await settle(hass)
    assert config_entry.runtime_data.history.fetch.finished
    bin_ = maps(config_entry)[SHADED][place]
    assert (bin_["day"], bin_["total"], bin_["count"]) == ("2026-06-21", 1.4, 2)
    assert len(bin_["history"]) == 9
    assert bin_["history"][-1] == 0.9
    assert bin_["history"][:-1] == pytest.approx([1 - TREE] * 8, abs=0.05)
    assert hass_storage[STORE]["data"]["shading"][SHADED][place] == bin_


@pytest.mark.parametrize("when", ["before", "during", "after"])
async def test_learn_again_does_not_bring_the_past_back(
    hass: HomeAssistant,
    config_entry: MockConfigEntry,
    query: MagicMock,
    hass_storage,
    hass_ws_client: WebSocketGenerator,
    when: str,
) -> None:
    await sunshine(hass, date(2026, 6, 1), TODAY)
    await set_up(hass, config_entry)
    client = await hass_ws_client(hass)
    if when == "before":
        await forget(client)
        # At once: a power cut must not undo it.
        assert taught(hass_storage) == {SHADED}
    gate = Gate(hass, query)
    config_entry.runtime_data.history.async_fetch(False)
    while not gate.shade:
        await gate.arrived()
        if when == "during" and gate.shade:
            await forget(client)
        gate.let()
    gate.let(1000)
    await settle(hass)
    assert config_entry.runtime_data.history.fetch.finished
    if when == "after":
        assert maps(config_entry)[SHADED]
        await forget(client)
    shading = config_entry.runtime_data.coordinator.plant.shading
    assert shading[SHADED].known_bins == 0
    assert shading[PANELS[1]].known_bins > 10
    # At most the measurement of this moment.
    stored = hass_storage[STORE]["data"]["shading"][SHADED]
    assert not any(bin_["history"] for bin_ in stored.values())
    assert taught(hass_storage) == EVERYTHING

    assert await hass.config_entries.async_reload(config_entry.entry_id)
    await settle(hass)
    await fetch_all(hass, config_entry)
    shading = config_entry.runtime_data.coordinator.plant.shading
    assert shading[SHADED].known_bins == 0


@pytest.mark.parametrize("when", ["before", "before a restart", "during"])
async def test_an_accepted_shade_wins_over_the_past(
    hass: HomeAssistant,
    config_entry: MockConfigEntry,
    query: MagicMock,
    hass_storage,
    hass_ws_client: WebSocketGenerator,
    when: str,
) -> None:
    await sunshine(hass, date(2026, 5, 20), TODAY)
    await set_up(hass, config_entry)
    # At noon the past knows the first panel as free.
    shine(hass, NOON, 700, 90, {PANELS[0]: 0.25})
    await config_entry.runtime_data.coordinator.async_refresh()
    client = await hass_ws_client(hass)

    async def accept() -> dict[str, list[float]]:
        await accept_shade(client)
        return finished_days(config_entry)[SHADED]

    if when != "during":
        before = await accept()
    if when == "before a restart":
        assert await hass.config_entries.async_reload(config_entry.entry_id)
        await settle(hass)
    gate = Gate(hass, query)
    config_entry.runtime_data.history.async_fetch(False)
    while not gate.shade:
        await gate.arrived()
        if when == "during" and gate.shade:
            before = await accept()
        gate.let()
    gate.let(1000)
    await settle(hass)
    assert config_entry.runtime_data.history.fetch.finished

    assert before
    after = finished_days(config_entry)[SHADED]
    assert {key: after[key] for key in before} == before
    assert len(after) > 10
    assert hass_storage[STORE]["data"]["shading"] == maps(config_entry)
    # Only the accepted bins carry the mark.
    marked = {key for key, b in maps(config_entry)[SHADED].items() if "accepted" in b}
    assert marked == set(before)

    assert await hass.config_entries.async_reload(config_entry.entry_id)
    await settle(hass)
    stored = hass_storage[STORE]["data"]["shading"][SHADED]
    assert {key for key, b in stored.items() if "accepted" in b} == marked
    await forget(client)
    stored = hass_storage[STORE]["data"]["shading"][SHADED]
    assert not any("accepted" in b or b["history"] for b in stored.values())


@pytest.mark.parametrize(
    "change", [{"tilt": 30}, {"azimuth": 175}, {"peak_power": 1700}, {"efficiency": 88}]
)
async def test_a_changed_surface_learns_its_past_anew(
    hass: HomeAssistant,
    config_entry: MockConfigEntry,
    hass_ws_client: WebSocketGenerator,
    change: dict[str, float],
) -> None:
    """Also a panel whose past was thrown away; the other surfaces stay."""
    await sunshine(hass, date(2026, 6, 1), TODAY)
    await set_up(hass, config_entry)
    await fetch_all(hass, config_entry)
    await forget(await hass_ws_client(hass))
    before = finished_days(config_entry)
    roof = config_entry.subentries["roof"]
    hass.config_entries.async_update_subentry(
        config_entry, roof, data={**roof.data, **change}
    )
    await settle(hass)
    shading = config_entry.runtime_data.coordinator.plant.shading
    assert all(shading[panel].known_bins == 0 for panel in PANELS)

    await fetch_all(hass, config_entry)
    shading = config_entry.runtime_data.coordinator.plant.shading
    assert all(shading[panel].known_bins > 10 for panel in PANELS)
    after = finished_days(config_entry)
    assert {u: after[u] for u in ("back", "wall")} == {
        u: before[u] for u in ("back", "wall")
    }
    await fetch_all(hass, config_entry)
    assert finished_days(config_entry) == after


async def test_stopped_while_it_learns(
    hass: HomeAssistant,
    config_entry: MockConfigEntry,
    query: MagicMock,
    hass_storage,
) -> None:
    """Nothing is half learned, and the next run learns all of it."""
    await sunshine(hass, date(2026, 4, 20), TODAY)
    await set_up(hass, config_entry)
    before = maps(config_entry)
    history = config_entry.runtime_data.history
    gate = Gate(hass, query)
    history.async_fetch(False)
    while not gate.shade:
        await gate.arrived()
        if gate.shade:
            assert history.fetch.month == "2026-04"
            history.async_stop_fetch()
        gate.let()
    gate.let(1000)
    await settle(hass)
    assert (history.fetch.running, history.fetch.finished) == (False, False)
    assert history.fetch.error is None
    # Thirty months of energies and April.
    assert (history.fetch.done, history.fetch.of) == (31, 33)
    assert maps(config_entry) == before
    assert taught(hass_storage) == set()

    gate.shade.clear()
    await fetch_all(hass, config_entry)
    assert gate.shade[0] == date(2026, 4, 20)
    assert taught(hass_storage) == EVERYTHING
    stopped = maps(config_entry)
    # The same as in one go.
    for unit, shade in config_entry.runtime_data.coordinator.plant.shading.items():
        shade._bins = ShadingMap.from_dict(before[unit])._bins
    history._shade.clear()
    await fetch_all(hass, config_entry)
    assert maps(config_entry) == stopped


async def test_a_failed_query_teaches_nothing(
    hass: HomeAssistant,
    config_entry: MockConfigEntry,
    query: MagicMock,
    hass_storage,
) -> None:
    await sunshine(hass, date(2026, 5, 25), TODAY)
    await set_up(hass, config_entry)
    before, real = maps(config_entry), query.side_effect

    def broken(*args: Any) -> Any:
        if "max" in args[-1] and dt_util.as_local(args[1]).month == 6:
            raise OSError("secret-xyz")
        return real(*args)

    query.side_effect = broken
    history = config_entry.runtime_data.history
    history.async_fetch(False)
    await settle(hass)
    assert (history.fetch.error, history.fetch.finished) == ("unknown", False)
    assert maps(config_entry) == before
    assert taught(hass_storage) == set()
    query.side_effect = real
    await fetch_all(hass, config_entry)
    assert taught(hass_storage) == EVERYTHING


async def test_unloaded_while_it_learns(
    hass: HomeAssistant,
    config_entry: MockConfigEntry,
    query: MagicMock,
    hass_storage,
) -> None:
    """The run ends while the entry unloads: both files know it, or neither."""
    await sunshine(hass, date(2026, 6, 1), TODAY)
    await set_up(hass, config_entry)
    before = maps(config_entry)
    gate = Gate(hass, query)
    history = config_entry.runtime_data.history
    history.async_fetch(False)
    while len(gate.shade) < 3:
        await gate.arrived()
        if len(gate.shade) < 3:
            gate.let()
    real = IntegrationCoordinator.async_save
    written = asyncio.Event()

    async def save(self: IntegrationCoordinator) -> None:
        """The maps are written; before the unload goes on, the run ends."""
        await real(self)
        written.set()
        gate.let(1000)
        for _ in range(500):
            # In a thread: the clock of the loop stands still.
            await hass.async_add_executor_job(threading.Event().wait, 0.01)
            if not history.fetch.running:
                break

    with patch.object(IntegrationCoordinator, "async_save", save):
        assert await hass.config_entries.async_unload(config_entry.entry_id)
    assert written.is_set()
    await settle(hass)
    assert not history.fetch.running
    assert not history.fetch.finished
    assert hass_storage[STORE]["data"]["shading"] == before
    assert taught(hass_storage) == set()

    assert await hass.config_entries.async_setup(config_entry.entry_id)
    await settle(hass)
    await fetch_all(hass, config_entry)
    assert taught(hass_storage) == EVERYTHING


async def test_unloaded_right_after_it_has_learned(
    hass: HomeAssistant, config_entry: MockConfigEntry, hass_storage
) -> None:
    """Cut off while it writes the maps: the unload writes the rest."""
    await sunshine(hass, date(2026, 6, 1), TODAY)
    await set_up(hass, config_entry)
    plant = config_entry.runtime_data.coordinator.plant
    real = IntegrationCoordinator.async_save
    unloads: list[asyncio.Task] = []

    async def save(self: IntegrationCoordinator) -> None:
        if not unloads:
            unload = hass.config_entries.async_unload(config_entry.entry_id)
            unloads.append(hass.async_create_task(unload, eager_start=False))
            await asyncio.sleep(0)
        await real(self)

    with patch.object(IntegrationCoordinator, "async_save", save):
        config_entry.runtime_data.history.async_fetch(False)
        await settle(hass)
    assert await unloads[0]
    assert taught(hass_storage) == EVERYTHING
    learned = {unit: shade.as_dict() for unit, shade in plant.shading.items()}
    assert any(bin_["history"] for bin_ in learned[SHADED].values())
    assert hass_storage[STORE]["data"]["shading"] == learned


async def test_an_earlier_version_reads_both_files(
    hass: HomeAssistant, config_entry: MockConfigEntry, hass_storage
) -> None:
    await sunshine(hass, date(2026, 6, 1), TODAY)
    await set_up(hass, config_entry)
    await fetch_all(hass, config_entry)
    # It knows nothing of the key beside the days.
    days, damaged = History.from_dict(hass_storage[KEY]["data"])
    assert (len(days), damaged) == (20, 0)
    for stored in hass_storage[STORE]["data"]["shading"].values():
        for bin_ in stored.values():
            assert set(bin_) == {"day", "total", "count", "history"}
        assert ShadingMap.from_dict(stored).as_dict() == stored


@pytest.mark.parametrize("damage", [[], "x", {SHADED: 7}, None])
async def test_damaged_marks_do_not_stop_the_plant(
    hass: HomeAssistant, config_entry: MockConfigEntry, hass_storage, damage: Any
) -> None:
    await sunshine(hass, date(2026, 6, 10), TODAY)
    hass_storage[KEY] = {
        "version": 1,
        "minor_version": 1,
        "key": KEY,
        "data": {"units": ["back"], "days": {"2026-06-12": ";7"}, "shade": damage},
    }
    await set_up(hass, config_entry)
    assert day_of(config_entry, date(2026, 6, 12)).panels == {"back": 7}
    await fetch_all(hass, config_entry)
    assert taught(hass_storage) == EVERYTHING


async def test_a_removed_panel_is_forgotten(
    hass: HomeAssistant, config_entry: MockConfigEntry, hass_storage
) -> None:
    """Its map is gone as well, so its mark must not outlive it."""
    await sunshine(hass, date(2026, 6, 10), TODAY)
    await set_up(hass, config_entry)
    await fetch_all(hass, config_entry)
    roof = config_entry.subentries["roof"]
    hass.config_entries.async_update_subentry(
        config_entry, roof, data={**roof.data, "panels": roof.data["panels"][1:]}
    )
    await settle(hass)
    assert await hass.config_entries.async_unload(config_entry.entry_id)
    assert taught(hass_storage) == EVERYTHING - {SHADED}


# --- The other sensors ------------------------------------------------------

SOC, INPUT, OUTPUT = "sensor.soc", "sensor.pv_input", "sensor.inverter_output"
WATCH = {
    "battery_soc_entity": SOC,
    "pv_input_entity": INPUT,
    "inverter_output_entity": OUTPUT,
}


async def past_hours(hass: HomeAssistant, entry: MockConfigEntry) -> list[PastHour]:
    """The hours a fetch learns from."""
    found: list[PastHour] = []

    def learn(_self: ShadeHistory, hours: list[PastHour]) -> int:
        found.extend(hours)
        return 0

    with patch.object(ShadeHistory, "learn", learn):
        await fetch_all(hass, entry)
    return found


@pytest.mark.parametrize("watched", [True, False])
async def test_battery_input_and_temperature_of_an_hour(
    hass: HomeAssistant, config_entry: MockConfigEntry, watched: bool
) -> None:
    """The battery only counts with the other sensors for the check."""
    await record(hass, YESTERDAY, YESTERDAY)
    nine = datetime(2026, 6, 20, 9, tzinfo=UTC)
    hour = timedelta(hours=1)
    # Full for a moment, and only almost full.
    keep(hass, SOC, {nine: 97}, "%", None, above=2)
    keep(hass, SOC, {nine + hour: 97}, "%", None, above=1.9)
    keep(hass, INPUT, {nine: 2.5}, "kW")
    keep(hass, "sensor.outside", {nine: 68}, "°F", "temperature")
    await async_wait_recording_done(hass)
    options = dict(WATCH)
    if not watched:
        del options["inverter_output_entity"]
    hass.config_entries.async_update_entry(
        config_entry, options={**config_entry.options, **options}
    )
    await set_up(hass, config_entry)
    hours = {h.start: h for h in await past_hours(hass, config_entry)}
    assert len(hours) == 8
    first, second = hours[nine], hours[nine + hour]
    assert first.readings.panels == {panel: WATTS[panel] for panel in PANELS}
    assert first.readings.surfaces == {"back": 300, "wall": 50}
    assert first.pv_input == pytest.approx(2500)
    assert first.readings.ambient == pytest.approx(20)
    assert first.readings.curtailed is watched
    assert not second.readings.curtailed
    assert (second.pv_input, second.readings.ambient) == (None, None)


async def test_without_the_other_sensors_their_checks_are_skipped(
    hass: HomeAssistant, config_entry: MockConfigEntry, query: MagicMock
) -> None:
    await sunshine(hass, YESTERDAY - ONE_DAY, YESTERDAY)
    hass.config_entries.async_update_entry(config_entry, options={})
    await set_up(hass, config_entry)
    await fetch_all(hass, config_entry)
    asked = [call.args[3] for call in query.call_args_list if "max" in call.args[-1]]
    assert asked == [{*PANELS, BACK, FRONT}]
    shading = config_entry.runtime_data.coordinator.plant.shading
    assert shading[PANELS[1]].known_bins > 10


@pytest.mark.parametrize(
    ("zone", "first", "last", "hours"),
    [
        ("Europe/London", date(2026, 3, 28), date(2026, 3, 30), [24, 23, 24]),
        ("Europe/London", date(2025, 10, 25), date(2025, 10, 27), [24, 25, 24]),
        ("Asia/Kolkata", date(2026, 6, 10), date(2026, 6, 12), [24, 24, 24]),
    ],
)
async def test_every_hour_of_the_past_comes_once(
    hass: HomeAssistant,
    config_entry: MockConfigEntry,
    zone: str,
    first: date,
    last: date,
    hours: list[int],
) -> None:
    """Also when the clocks change, and where they differ by half an hour."""
    await hass.config.async_set_time_zone(zone)
    await record(hass, first - ONE_DAY, last + ONE_DAY, hours=None)
    await set_up(hass, config_entry)
    found = await past_hours(hass, config_entry)
    starts = [hour.start for hour in found]
    assert starts == sorted(set(starts))
    for hour in found:
        assert hour.start.minute == 0
        assert hour.day == dt_util.as_local(hour.start).date().isoformat()
    counted = [sum(h.day == day for h in found) for day in span(first, last)]
    assert counted == hours
