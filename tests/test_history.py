"""The history of a plant: kept over midnight and restarts, and asked for."""

from __future__ import annotations

import json
from collections.abc import Iterator
from datetime import UTC, datetime, timedelta
from pathlib import Path
from time import sleep
from typing import Any
from unittest.mock import AsyncMock, patch

import pytest
from freezegun.api import FrozenDateTimeFactory
from homeassistant.config_entries import ConfigEntryState
from homeassistant.const import EVENT_HOMEASSISTANT_FINAL_WRITE
from homeassistant.core import HomeAssistant
from homeassistant.helpers.storage import Store
from pytest_homeassistant_custom_component.common import (
    MockConfigEntry,
    async_fire_time_changed,
)
from pytest_homeassistant_custom_component.typing import WebSocketGenerator

from custom_components.bright_side.const import DOMAIN
from custom_components.bright_side.engine.history import KEEP, Day
from custom_components.bright_side.sources import SourceError

from .synthetic import NIGHT, NOON
from .test_forecast_sensors import fetch, move, set_up, sky  # noqa: F401

KEY = f"{DOMAIN}.greenwich.history"
MINUTE = timedelta(minutes=1)
# Local midnight in London is 23:00 UTC in June.
MIDNIGHT = datetime(2026, 6, 21, 23, tzinfo=UTC)
# Taken before the fixtures replace them.
REAL_STORE = {
    name: getattr(Store, name)
    for name in ("_async_load", "_async_write_data", "async_remove")
}
TODAY, TOMORROW, AFTER = "2026-06-21", "2026-06-22", "2026-06-23"


def days(entry: MockConfigEntry) -> dict[str, str]:
    return entry.runtime_data.history.days.as_dict()["days"]


def file(data: Any, version: int = 1) -> dict[str, Any]:
    return {"version": version, "minor_version": 1, "key": KEY, "data": data}


def told(caplog: pytest.LogCaptureFixture) -> str:
    """The log without what the mocked storage writes into it."""
    return "\n".join(
        r.getMessage() for r in caplog.records if r.name.startswith("custom_components")
    )


async def refresh(entry: MockConfigEntry) -> None:
    await entry.runtime_data.coordinator.forecast.async_refresh()


def dimmer(fetch: AsyncMock) -> None:  # noqa: F811
    """From now on the source expects less sun."""
    fetch.return_value = sky(NIGHT, 4, dni=300)


# --- What is kept -----------------------------------------------------------


async def test_the_last_forecast_before_midnight_stays(
    hass: HomeAssistant,
    config_entry: MockConfigEntry,
    freezer: FrozenDateTimeFactory,
    fetch: AsyncMock,  # noqa: F811
    hass_storage,
) -> None:
    await set_up(hass, config_entry, freezer, MIDNIGHT - 60 * MINUTE)
    assert set(days(config_entry)) == {TOMORROW}
    bright = days(config_entry)[TOMORROW]

    dimmer(fetch)
    freezer.move_to(MIDNIGHT - MINUTE)
    await refresh(config_entry)
    evening = days(config_entry)[TOMORROW]
    assert evening != bright
    pending = config_entry.runtime_data.coordinator.scorecard._pending[TOMORROW]
    kept = config_entry.runtime_data.history.days.day(TOMORROW)
    assert len(kept.forecast) == 24
    # The same steps as the hit rate, rounded by the hour.
    assert sum(kept.forecast) == pytest.approx(sum(pending.surfaces.values()), abs=12)

    fetch.return_value = sky(NIGHT, 4)
    freezer.move_to(MIDNIGHT)
    await refresh(config_entry)
    assert days(config_entry)[TOMORROW] == evening
    assert set(days(config_entry)) == {TOMORROW, AFTER}

    assert await hass.config_entries.async_reload(config_entry.entry_id)
    await hass.async_block_till_done(wait_background_tasks=True)
    assert days(config_entry)[TOMORROW] == evening


@pytest.mark.parametrize("online", [True, False])
async def test_a_restart_over_midnight(
    hass: HomeAssistant,
    config_entry: MockConfigEntry,
    freezer: FrozenDateTimeFactory,
    fetch: AsyncMock,  # noqa: F811
    hass_storage,
    online: bool,
) -> None:
    await set_up(hass, config_entry, freezer, MIDNIGHT - 2 * MINUTE)
    evening = days(config_entry)[TOMORROW]
    dimmer(fetch)
    if not online:
        fetch.side_effect = SourceError("offline")
    assert await hass.config_entries.async_unload(config_entry.entry_id)
    freezer.move_to(MIDNIGHT + MINUTE)
    assert await hass.config_entries.async_setup(config_entry.entry_id)
    await hass.async_block_till_done(wait_background_tasks=True)
    assert days(config_entry)[TOMORROW] == evening
    assert set(days(config_entry)) == {TOMORROW, AFTER}


async def test_a_restart_just_before_midnight(
    hass: HomeAssistant,
    config_entry: MockConfigEntry,
    freezer: FrozenDateTimeFactory,
    fetch: AsyncMock,  # noqa: F811
    hass_storage,
) -> None:
    """Without internet the value stays, with it the new forecast counts."""
    await set_up(hass, config_entry, freezer, MIDNIGHT - 5 * MINUTE)
    evening = days(config_entry)[TOMORROW]
    fetch.side_effect = SourceError("offline")
    freezer.move_to(MIDNIGHT - 3 * MINUTE)
    assert await hass.config_entries.async_reload(config_entry.entry_id)
    await hass.async_block_till_done(wait_background_tasks=True)
    assert days(config_entry) == {TOMORROW: evening}

    dimmer(fetch)
    fetch.side_effect = None
    freezer.move_to(MIDNIGHT - MINUTE)
    assert await hass.config_entries.async_reload(config_entry.entry_id)
    await hass.async_block_till_done(wait_background_tasks=True)
    assert set(days(config_entry)) == {TOMORROW}
    assert days(config_entry)[TOMORROW] != evening


@pytest.mark.parametrize(
    ("evening", "tomorrow", "hours"),
    [
        (datetime(2026, 3, 28, 23, 50, tzinfo=UTC), "2026-03-29", 23),
        (datetime(2026, 10, 24, 22, 50, tzinfo=UTC), "2026-10-25", 25),
    ],
)
async def test_the_evening_before_the_clocks_change(
    hass: HomeAssistant,
    config_entry: MockConfigEntry,
    freezer: FrozenDateTimeFactory,
    fetch: AsyncMock,  # noqa: F811
    evening: datetime,
    tomorrow: str,
    hours: int,
) -> None:
    fetch.return_value = sky(evening.replace(hour=0, minute=0), 4)
    await set_up(hass, config_entry, freezer, evening)
    assert set(days(config_entry)) == {tomorrow}
    forecast = config_entry.runtime_data.history.days.day(tomorrow).forecast
    assert len(forecast) == hours


async def test_a_forecast_with_a_gap_tomorrow_is_not_kept(
    hass: HomeAssistant,
    config_entry: MockConfigEntry,
    freezer: FrozenDateTimeFactory,
    fetch: AsyncMock,  # noqa: F811
    hass_storage,
) -> None:
    fetch.return_value = sky(NIGHT, 1)
    await set_up(hass, config_entry, freezer)
    assert days(config_entry) == {}
    # Nothing to write, so no file either.
    assert await hass.config_entries.async_unload(config_entry.entry_id)
    assert KEY not in hass_storage


# --- The file ---------------------------------------------------------------


async def test_written_an_hour_after_the_first_change(
    hass: HomeAssistant,
    config_entry: MockConfigEntry,
    freezer: FrozenDateTimeFactory,
    fetch: AsyncMock,  # noqa: F811
    hass_storage,
) -> None:
    await set_up(hass, config_entry, freezer)
    dimmer(fetch)
    await refresh(config_entry)
    # The clock stands still, only the timers that are due by then run.
    async_fire_time_changed(hass, NOON + 59 * MINUTE)
    await hass.async_block_till_done(wait_background_tasks=True)
    assert KEY not in hass_storage
    async_fire_time_changed(hass, NOON + 61 * MINUTE)
    await hass.async_block_till_done(wait_background_tasks=True)
    assert hass_storage[KEY]["data"]["days"] == days(config_entry)


async def test_a_write_is_asked_for_once(
    hass: HomeAssistant,
    config_entry: MockConfigEntry,
    freezer: FrozenDateTimeFactory,
    fetch: AsyncMock,  # noqa: F811
    hass_storage,
) -> None:
    """However often the forecast changes, the hour does not start over."""
    with patch.object(Store, "async_delay_save", autospec=True) as delayed:
        await set_up(hass, config_entry, freezer)
        dimmer(fetch)
        await refresh(config_entry)
        mine = [c.args for c in delayed.call_args_list if c.args[0].key == KEY]
        assert [delay for *_, delay in mine] == [3600]
        # The write takes what is there by then, and the next change asks again.
        _, data_func, _ = mine[0]
        assert data_func()["days"] == days(config_entry)
        delayed.reset_mock()
        await refresh(config_entry)
        assert not delayed.called
        fetch.return_value = sky(NIGHT, 4)
        await refresh(config_entry)
        assert [c.args[0].key for c in delayed.call_args_list] == [KEY]


async def test_written_when_home_assistant_stops(
    hass: HomeAssistant,
    config_entry: MockConfigEntry,
    freezer: FrozenDateTimeFactory,
    fetch: AsyncMock,  # noqa: F811
    hass_storage,
) -> None:
    await set_up(hass, config_entry, freezer)
    assert KEY not in hass_storage
    hass.bus.async_fire(EVENT_HOMEASSISTANT_FINAL_WRITE)
    await hass.async_block_till_done()
    assert hass_storage[KEY]["data"]["days"] == days(config_entry)


async def test_the_entry_takes_its_file_with_it(
    hass: HomeAssistant,
    config_entry: MockConfigEntry,
    freezer: FrozenDateTimeFactory,
    fetch: AsyncMock,  # noqa: F811
    hass_storage,
) -> None:
    await set_up(hass, config_entry, freezer)
    history = config_entry.runtime_data.history
    steps = config_entry.runtime_data.coordinator._forecast_steps
    assert await hass.config_entries.async_unload(config_entry.entry_id)
    assert hass_storage[KEY]["data"]["days"]

    # Whatever still arrives for the old one is not written any more.
    with patch.object(Store, "async_delay_save") as delayed:
        history.async_predict(steps, datetime(2026, 6, 22, tzinfo=UTC).date())
    assert not delayed.called

    await hass.config_entries.async_remove(config_entry.entry_id)
    await hass.async_block_till_done()
    assert KEY not in hass_storage


async def test_a_failed_setup_leaves_no_write_behind(
    hass: HomeAssistant,
    config_entry: MockConfigEntry,
    freezer: FrozenDateTimeFactory,
    fetch: AsyncMock,  # noqa: F811
    hass_storage,
) -> None:
    """It would come an hour later, over what the next attempt wrote."""
    with patch(
        "custom_components.bright_side.create_devices", side_effect=RuntimeError
    ):
        with pytest.raises(AssertionError):
            await set_up(hass, config_entry, freezer)
        await hass.async_block_till_done(wait_background_tasks=True)
    assert config_entry.state is ConfigEntryState.SETUP_ERROR
    # Written at once instead.
    assert set(hass_storage.pop(KEY)["data"]["days"]) == {TOMORROW}
    hass.bus.async_fire(EVENT_HOMEASSISTANT_FINAL_WRITE)
    await move(hass, freezer, MIDNIGHT)
    assert KEY not in hass_storage


@pytest.mark.parametrize(
    "stored",
    [
        file(["secret-xyz"]),
        file({"units": "secret-xyz", "days": {}}),
        file({"days": {TODAY: "secret-xyz"}}),
        # Written by a version that does not exist yet.
        file({"units": [], "days": {TODAY: "5:1"}}, version=2),
    ],
)
async def test_an_unreadable_file_starts_empty(
    hass: HomeAssistant,
    config_entry: MockConfigEntry,
    freezer: FrozenDateTimeFactory,
    fetch: AsyncMock,  # noqa: F811
    hass_storage,
    caplog: pytest.LogCaptureFixture,
    stored: dict[str, Any],
) -> None:
    hass_storage[KEY] = stored
    await set_up(hass, config_entry, freezer)
    assert config_entry.state is ConfigEntryState.LOADED
    assert set(days(config_entry)) == {TOMORROW}
    assert told(caplog).count("istory") == 1
    assert "Stored history not readable, it starts empty" in told(caplog)
    assert "secret-xyz" not in told(caplog)


async def test_a_damaged_day_goes_alone(
    hass: HomeAssistant,
    config_entry: MockConfigEntry,
    freezer: FrozenDateTimeFactory,
    fetch: AsyncMock,  # noqa: F811
    hass_storage,
    caplog: pytest.LogCaptureFixture,
) -> None:
    hass_storage[KEY] = file(
        {"units": [], "days": {"2026-06-19": "secret-xyz", TODAY: "9:100"}}
    )
    await set_up(hass, config_entry, freezer)
    assert set(days(config_entry)) == {TODAY, TOMORROW}
    assert "Stored history: 1 damaged days left out" in caplog.text
    assert "secret-xyz" not in told(caplog)


@pytest.fixture
def real_files(hass: HomeAssistant, tmp_path: Path) -> Iterator[Path]:
    """The storage of Home Assistant as it is, in a folder of its own."""
    hass.config.config_dir = str(tmp_path)
    with patch.multiple(Store, **REAL_STORE):
        yield tmp_path


async def test_real_files(
    hass: HomeAssistant,
    config_entry: MockConfigEntry,
    freezer: FrozenDateTimeFactory,
    fetch: AsyncMock,  # noqa: F811
    real_files: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Reload while a write is running, a file that is no JSON, removal."""
    path = real_files / ".storage" / KEY
    await set_up(hass, config_entry, freezer)
    history = config_entry.runtime_data.history
    # A day no forecast brings back.
    history.days.put(TODAY, Day((0,) * 9 + (100,)), TODAY)
    before = days(config_entry)
    write = history._store._write_prepared_data

    def slow(mode: str, data: str | bytes) -> None:
        path.parent.mkdir(exist_ok=True)
        path.write_text('{"version": 1, "da')
        sleep(0.3)
        write(mode, data)

    monkeypatch.setattr(history._store, "_write_prepared_data", slow)
    running = hass.async_create_task(
        history._store.async_save(history._data_to_save()), eager_start=True
    )
    assert not running.done()
    assert await hass.config_entries.async_reload(config_entry.entry_id)
    await hass.async_block_till_done(wait_background_tasks=True)
    assert running.done()
    assert config_entry.runtime_data.history is not history
    assert days(config_entry) == before
    assert json.loads(path.read_text())["data"]["days"] == before

    assert await hass.config_entries.async_unload(config_entry.entry_id)
    path.write_text('{"version": 1, "da')
    assert await hass.config_entries.async_setup(config_entry.entry_id)
    await hass.async_block_till_done(wait_background_tasks=True)
    assert config_entry.state is ConfigEntryState.LOADED
    assert set(days(config_entry)) == {TOMORROW}

    await hass.config_entries.async_remove(config_entry.entry_id)
    await hass.async_block_till_done()
    assert not path.exists()


# --- The command ------------------------------------------------------------


IDLE = {
    "running": False,
    "month": None,
    "done": 0,
    "of": 0,
    "error": None,
    "finished": False,
}


async def ask(client, **values: Any) -> dict[str, Any]:
    await client.send_json_auto_id({"type": f"{DOMAIN}/history", **values})
    return await client.receive_json()


SCORE = f"{DOMAIN}.greenwich"


@pytest.fixture
async def recorded(
    hass: HomeAssistant,
    config_entry: MockConfigEntry,
    freezer: FrozenDateTimeFactory,
    fetch: AsyncMock,  # noqa: F811
    hass_storage,
) -> MockConfigEntry:
    """A plant with some invented days behind it."""
    await set_up(hass, config_entry, freezer)
    assert await hass.config_entries.async_unload(config_entry.entry_id)
    hass_storage[SCORE]["data"]["score"] |= {
        "surfaces": ["roof", "back", "wall"],
        "facades": [],
        "days": {
            "2026-06-15": "missing",
            "2026-06-16": "200;1000/900,500/600,/0;",
            "2026-06-19": "200;7000/900,500/600,20/0;",
        },
    }
    first = config_entry.subentries["roof"].data["panels"][0]["id"]
    hass_storage[KEY]["data"] = {
        "units": [first, "back", "gone"],
        "days": {
            "2026-06-18": "9:100,200",
            "2026-06-19": "9:100,300,0;50,60",
            "2026-06-20": "24:;,70;5;r",
        },
    }
    assert await hass.config_entries.async_setup(config_entry.entry_id)
    await hass.async_block_till_done(wait_background_tasks=True)
    return config_entry


async def test_a_period(
    hass: HomeAssistant,
    recorded: MockConfigEntry,
    hass_ws_client: WebSocketGenerator,
    hass_read_only_access_token: str,
) -> None:
    client = await hass_ws_client(hass, hass_read_only_access_token)
    answer = (await ask(client, start="2026-06-15", end="2026-06-20"))["result"]

    def row(day: int, measured, forecast, recalculated=False) -> dict[str, Any]:
        return {
            "day": f"2026-06-{day}",
            "measured": measured,
            "forecast": forecast,
            "recalculated": recalculated,
        }

    assert answer == {
        # The hit rate knew a forecast before the history began.
        "first": "2026-06-16",
        "days": [
            row(15, None, None),
            row(16, None, 1500),
            row(17, None, None),
            row(18, None, 300),
            # Both know this day: the hours count.
            row(19, 110, 400),
            row(20, 75, 0, True),
        ],
        "panels": [
            {"surface": "roof", "panel": "1.1", "wh": 50, "days": 1},
            {"surface": "back", "panel": None, "wh": 130, "days": 2},
        ],
        "statistics": {"available": False, "missing": []},
        "fetch": IDLE,
        "energy_to_fetch": False,
    }


async def test_one_day(
    hass: HomeAssistant,
    recorded: MockConfigEntry,
    hass_ws_client: WebSocketGenerator,
) -> None:
    client = await hass_ws_client(hass)
    day = "2026-06-19"
    answer = (await ask(client, start=day, end=day))["result"]
    assert [d["day"] for d in answer["days"]] == [day]
    assert answer["hours"] == {"forecast": [0] * 9 + [100, 300, 0]}
    # Only the sum is known.
    day = "2026-06-16"
    answer = (await ask(client, start=day, end=day))["result"]
    assert answer["days"][0]["forecast"] == 1500
    assert answer["hours"] == {"forecast": None}
    # Nothing named: today.
    answer = (await ask(client))["result"]
    assert [d["day"] for d in answer["days"]] == [TODAY]
    assert "hours" in answer
    answer = (await ask(client, start="2026-06-20"))["result"]
    assert [d["day"] for d in answer["days"]] == ["2026-06-20", TODAY]


async def test_before_the_first_day(
    hass: HomeAssistant,
    recorded: MockConfigEntry,
    hass_ws_client: WebSocketGenerator,
) -> None:
    client = await hass_ws_client(hass)
    answer = (await ask(client, start="2026-01-01", end="2026-01-31"))["result"]
    assert answer["first"] == "2026-06-16"
    assert len(answer["days"]) == 31
    assert all(d["forecast"] is d["measured"] is None for d in answer["days"])
    assert answer["panels"] == []


async def test_a_plant_without_history(
    hass: HomeAssistant,
    sunny_plant: MockConfigEntry,
    hass_ws_client: WebSocketGenerator,
) -> None:
    answer = (await ask(await hass_ws_client(hass)))["result"]
    assert answer["first"] is None
    assert answer["hours"] == {"forecast": None}
    assert answer["panels"] == []


async def test_periods_that_are_refused(
    hass: HomeAssistant,
    recorded: MockConfigEntry,
    hass_ws_client: WebSocketGenerator,
) -> None:
    client = await hass_ws_client(hass)
    last = datetime(2026, 6, 20).date()
    longest = (last - timedelta(days=KEEP - 1)).isoformat()
    too_long = (last - timedelta(days=KEEP)).isoformat()
    for period in (
        {"start": "2026-06-20", "end": "2026-06-19"},
        {"start": too_long, "end": "2026-06-20"},
        {"start": "yesterday"},
    ):
        answer = await ask(client, **period)
        assert answer["error"]["code"] == "invalid_format", period
    answer = await ask(client, start=longest, end="2026-06-20")
    assert len(answer["result"]["days"]) == KEEP


async def test_without_a_loaded_entry(
    hass: HomeAssistant,
    recorded: MockConfigEntry,
    hass_ws_client: WebSocketGenerator,
) -> None:
    client = await hass_ws_client(hass)
    answer = await ask(client, entry_id="other")
    assert answer["error"]["code"] == "not_found"
    assert await hass.config_entries.async_unload(recorded.entry_id)
    answer = await ask(client)
    assert answer["error"]["code"] == "not_found"


async def test_measured_days_are_kept_like_the_others(
    hass: HomeAssistant, recorded: MockConfigEntry
) -> None:
    """A reload changes nothing about them."""
    history = recorded.runtime_data.history.days
    before = history.as_dict()
    assert history.day("2026-06-20") == Day((0,) * 24, {"back": 70}, 5, True)
    assert await hass.config_entries.async_reload(recorded.entry_id)
    await hass.async_block_till_done(wait_background_tasks=True)
    assert recorded.runtime_data.history.days.as_dict() == before


async def test_without_the_recorder_nothing_is_read(
    hass: HomeAssistant,
    recorded: MockConfigEntry,
    freezer: FrozenDateTimeFactory,
    hass_ws_client: WebSocketGenerator,
    caplog: pytest.LogCaptureFixture,
) -> None:
    """Everything else works, and no night is logged."""
    before = days(recorded)["2026-06-19"]
    client = await hass_ws_client(hass)
    request = {"type": f"{DOMAIN}/history/fetch", "entry_id": recorded.entry_id}
    await client.send_json_auto_id(request)
    answer = await client.receive_json()
    assert answer["error"]["code"] == "no_recorder"
    await client.send_json_auto_id({**request, "stop": True})
    assert (await client.receive_json())["result"] == IDLE
    caplog.clear()
    await move(hass, freezer, MIDNIGHT + 31 * MINUTE)
    assert days(recorded)["2026-06-19"] == before
    assert recorded.runtime_data.history.days.day(TODAY).measured is None
    assert "tatistics" not in told(caplog)
