"""The energies of the history, read from invented statistics (no network).

A module of its own, like ``test_forecast_recorder.py``: the recorder must start
before ``hass``.
"""

from __future__ import annotations

import asyncio
import threading
from collections.abc import AsyncIterator, Callable, Iterator
from datetime import UTC, date, datetime, timedelta
from typing import Any
from unittest.mock import MagicMock, patch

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

from custom_components.bright_side.const import DOMAIN
from custom_components.bright_side.engine.history import Day
from custom_components.bright_side.history import (
    QUERY_DAYS,
    _last_readable,
    _readable,
    _spans,
)

from .conftest import PANELS, WALL, shine, surface_data
from .synthetic import NOON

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
        statistics.async_import_statistics(
            hass,
            {
                "source": "recorder",
                "statistic_id": sensor,
                "name": None,
                "unit_of_measurement": unit,
                "unit_class": "power",
                "mean_type": StatisticMeanType.ARITHMETIC,
                "has_sum": False,
            },
            [{"start": s, "mean": watts, "min": watts, "max": watts} for s in starts],
        )
    await async_wait_recording_done(hass)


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
        self.starts: list[date] = []
        query.side_effect = self._held

    def _held(self, *args: Any) -> Any:
        self.starts.append(dt_util.as_local(args[1]).date())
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
    status = (await order(client, forecasts=True))["result"]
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
    assert (status["done"], status["finished"], status["error"]) == (30, True, None)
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
