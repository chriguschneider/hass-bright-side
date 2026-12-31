"""ADR-0007: MeteoSwiss, read through its integration inside Home Assistant.

The forecast entries are invented; their shape is the one in docs/upstream.md,
section MeteoSwiss. No network: the weather action is a fake registered here.
"""

from __future__ import annotations

import json
import logging
from datetime import UTC, datetime, timedelta
from typing import Any
from unittest.mock import AsyncMock, patch

import pytest
import voluptuous as vol
from freezegun.api import FrozenDateTimeFactory
from homeassistant.config_entries import ConfigEntryState
from homeassistant.core import (
    CoreState,
    HomeAssistant,
    ServiceCall,
    SupportsResponse,
)
from homeassistant.data_entry_flow import FlowResultType
from homeassistant.helpers.json import ExtendedJSONEncoder
from pytest_homeassistant_custom_component.common import (
    MockConfigEntry,
    async_fire_time_changed,
)
from pytest_homeassistant_custom_component.test_util.aiohttp import (
    AiohttpClientMocker,
)

from custom_components.bright_side.const import (
    CONF_FORECAST_SOURCE,
    CONF_WEATHER_ENTITY,
    DOMAIN,
    SOURCE_METEOSWISS,
    SOURCE_OPEN_METEO,
)
from custom_components.bright_side.coordinator import FORECAST_RETRIES, STORAGE_VERSION
from custom_components.bright_side.diagnostics import (
    TO_REDACT,
    async_get_config_entry_diagnostics,
)
from custom_components.bright_side.sources import (
    Interval,
    SourceFormatError,
    SourceUnavailable,
)
from custom_components.bright_side.sources.meteoswiss import (
    ATTRIBUTION,
    async_fetch,
    parse,
)

from .conftest import shine
from .synthetic import NOON

ENTITY = "weather.invented_place"
HOUR = timedelta(hours=1)
DNI = "sensor.bright_side_direct_normal_irradiance"
GHI = "sensor.bright_side_global_horizontal_irradiance"
# The forecast starts at noon: the morning, and so the whole day, is unknown.
REMAINING = "sensor.bright_side_forecast_energy_remaining_today"
TODAY = "sensor.bright_side_forecast_energy_today"
# The observatory's own zone: the local day starts at 23:00 UTC in June.
TIME_ZONE = "Europe/London"
# 03:00 local, before sunrise: a forecast from here covers the daylight of today.
MORNING = NOON - timedelta(hours=10)
OPEN_METEO = "custom_components.bright_side.sources.open_meteo.async_fetch"
FETCH = "custom_components.bright_side.sources.meteoswiss.async_fetch"


def entries(first_end: datetime, hours: int, **values: Any) -> list[dict]:
    """Hourly entries as the weather entity hands them over."""
    return [
        {
            "datetime": (first_end + HOUR * n).isoformat(),
            "condition": "sunny",
            "radiation": 500,
            "diffuse_radiation": 100,
            **values,
        }
        for n in range(hours)
    ]


class FakeWeather:
    """``weather.get_forecasts`` for the entities it knows, a record of calls."""

    def __init__(self, hass: HomeAssistant) -> None:
        self.forecasts: dict[str, list[dict]] = {}
        self.calls: list[dict] = []
        hass.services.async_register(
            "weather",
            "get_forecasts",
            self._handle,
            supports_response=SupportsResponse.ONLY,
        )

    async def _handle(self, call: ServiceCall) -> dict:
        self.calls.append(dict(call.data))
        wanted = call.data["entity_id"]
        wanted = [wanted] if isinstance(wanted, str) else wanted
        return {
            entity: {"forecast": forecast}
            for entity, forecast in self.forecasts.items()
            if entity in wanted
        }


# --- parse ---


def test_an_entry_is_the_hour_before_its_datetime() -> None:
    end = datetime(2026, 6, 21, 12, tzinfo=UTC)
    result = parse(entries(end, 3))
    assert result == [
        Interval(end + HOUR * (n - 1), end + HOUR * n, 500.0, 100.0) for n in range(3)
    ]


def test_local_times_are_kept_as_they_are() -> None:
    entry = {
        "datetime": "2026-06-21T14:00:00+02:00",
        "radiation": 1,
        "diffuse_radiation": 1,
    }
    result = parse([entry])
    assert result[0].end == datetime(2026, 6, 21, 12, tzinfo=UTC)


def test_without_diffuse_it_says_what_to_do() -> None:
    old = [
        {k: v for k, v in e.items() if k != "diffuse_radiation"}
        for e in entries(NOON, 3)
    ]
    with pytest.raises(SourceFormatError) as err:
        parse(old)
    message = str(err.value)
    assert "update the MeteoSwiss integration" in message
    assert "hourly forecast" in message


def test_an_empty_forecast_says_to_turn_on_the_hourly_one() -> None:
    with pytest.raises(SourceFormatError, match="turn on its hourly forecast"):
        parse([])


def test_missing_values_at_the_end_shorten_the_forecast() -> None:
    forecast = entries(NOON, 5)
    forecast[3]["diffuse_radiation"] = None
    del forecast[4]["radiation"]
    assert len(parse(forecast)) == 3


def test_entries_without_global_radiation_raise() -> None:
    # Counted as success, it would replace the last forecast with nothing.
    with pytest.raises(SourceFormatError, match="MeteoSwiss forecast contains no"):
        parse(entries(NOON, 5, radiation=None))


@pytest.mark.parametrize("name", ["radiation", "diffuse_radiation"])
def test_a_gap_in_the_middle_raises(name: str) -> None:
    forecast = entries(NOON, 5)
    forecast[2][name] = None
    with pytest.raises(SourceFormatError, match=f"{name} missing"):
        parse(forecast)


@pytest.mark.parametrize("value", [-1, "500", True, float("nan")])
def test_invalid_values_raise(value: object) -> None:
    forecast = entries(NOON, 2)
    forecast[0]["radiation"] = value
    with pytest.raises(SourceFormatError, match="invalid"):
        parse(forecast)


@pytest.mark.parametrize("stamp", ["tomorrow", "2026-06-21T12:00:00", 1782043200])
def test_a_time_without_zone_raises(stamp: object) -> None:
    forecast = entries(NOON, 1)
    forecast[0]["datetime"] = stamp
    with pytest.raises(SourceFormatError, match="datetime"):
        parse(forecast)


def test_entries_must_be_hourly() -> None:
    forecast = entries(NOON, 3)
    del forecast[1]
    with pytest.raises(SourceFormatError, match="not hourly"):
        parse(forecast)


# --- fetch through Home Assistant ---


async def test_fetch_asks_for_the_hourly_forecast(hass: HomeAssistant) -> None:
    weather = FakeWeather(hass)
    weather.forecasts[ENTITY] = entries(NOON, 2)
    result = await async_fetch(hass, ENTITY)
    assert len(result) == 2
    assert weather.calls == [{"entity_id": ENTITY, "type": "hourly"}]


async def test_fetch_of_a_missing_entity_is_unavailable(hass: HomeAssistant) -> None:
    FakeWeather(hass)
    with pytest.raises(SourceUnavailable) as err:
        await async_fetch(hass, ENTITY)
    # The entity may name a place; diagnostics show the error.
    assert ENTITY not in str(err.value)


async def test_fetch_without_weather_is_unavailable(hass: HomeAssistant) -> None:
    with pytest.raises(SourceUnavailable):
        await async_fetch(hass, ENTITY)


# --- in the coordinator ---


@pytest.fixture
def weather(hass: HomeAssistant) -> FakeWeather:
    weather = FakeWeather(hass)
    weather.forecasts[ENTITY] = entries(NOON + HOUR, 24)
    return weather


async def set_up(
    hass: HomeAssistant,
    entry: MockConfigEntry,
    freezer: FrozenDateTimeFactory,
    when: datetime = NOON,
) -> None:
    hass.config_entries.async_update_entry(
        entry,
        options={
            **entry.options,
            CONF_FORECAST_SOURCE: SOURCE_METEOSWISS,
            CONF_WEATHER_ENTITY: ENTITY,
        },
    )
    freezer.move_to(when)
    shine(hass, when, 700, 90)
    assert await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done(wait_background_tasks=True)


async def test_hours_become_quarters(
    hass: HomeAssistant,
    config_entry: MockConfigEntry,
    freezer: FrozenDateTimeFactory,
    weather: FakeWeather,
) -> None:
    await set_up(hass, config_entry, freezer)

    forecast = config_entry.runtime_data.coordinator.forecast
    assert forecast.source == SOURCE_METEOSWISS
    quarters = forecast.intervals()
    assert len(quarters) == 96
    assert quarters[0].start == NOON
    assert quarters[0].end - quarters[0].start == timedelta(minutes=15)
    first_hour = quarters[:4]
    assert sum(q.global_ for q in first_hour) / 4 == pytest.approx(500)
    assert hass.states.get(GHI).attributes["forecast_age"] == 0
    state = hass.states.get(REMAINING)
    assert float(state.state) > 0
    assert state.attributes["attribution"] == ATTRIBUTION == "Source: MeteoSwiss"


async def test_nothing_is_sent_to_open_meteo(
    hass: HomeAssistant,
    config_entry: MockConfigEntry,
    freezer: FrozenDateTimeFactory,
    weather: FakeWeather,
    aioclient_mock: AiohttpClientMocker,
) -> None:
    with patch(OPEN_METEO, AsyncMock(return_value=[])) as open_meteo:
        await set_up(hass, config_entry, freezer)
        later = NOON + timedelta(hours=3)
        freezer.move_to(later)
        async_fire_time_changed(hass, later)
        await hass.async_block_till_done(wait_background_tasks=True)

    open_meteo.assert_not_called()
    assert aioclient_mock.call_count == 0
    assert len(weather.calls) >= 2


async def test_a_missing_entity_is_retried_beside_the_measurement(
    hass: HomeAssistant,
    config_entry: MockConfigEntry,
    freezer: FrozenDateTimeFactory,
) -> None:
    # Right after a start the MeteoSwiss entity may not be there yet.
    weather = FakeWeather(hass)
    await set_up(hass, config_entry, freezer)

    coordinator = config_entry.runtime_data.coordinator
    forecast = coordinator.forecast
    assert forecast.failures == 1
    assert forecast.next_refresh == NOON + FORECAST_RETRIES[0]
    assert coordinator.last_update_success
    assert float(hass.states.get(DNI).state) == pytest.approx(700, abs=1)
    assert hass.states.get(GHI).attributes["forecast_age"] is None

    weather.forecasts[ENTITY] = entries(NOON + HOUR, 24)
    retry = forecast.next_refresh
    shine(hass, retry, 700, 90)
    freezer.move_to(retry)
    async_fire_time_changed(hass, retry)
    await hass.async_block_till_done(wait_background_tasks=True)

    assert forecast.failures == 0
    assert forecast.intervals(retry)
    assert hass.states.get(GHI).attributes["forecast_age"] == 0
    assert float(hass.states.get(DNI).state) == pytest.approx(700, abs=5)


# --- the entity comes later ---


async def move(hass: HomeAssistant, freezer: FrozenDateTimeFactory, when) -> None:
    shine(hass, when, 700, 90)
    freezer.move_to(when)
    async_fire_time_changed(hass, when)
    await hass.async_block_till_done(wait_background_tasks=True)


async def appear(hass: HomeAssistant, weather: FakeWeather, state: str) -> None:
    weather.forecasts[ENTITY] = entries(NOON + HOUR, 24)
    hass.states.async_set(ENTITY, state)
    await hass.async_block_till_done(wait_background_tasks=True)


@pytest.mark.parametrize(
    "before",
    [None, "unavailable", "unknown"],
    ids=["missing", "unavailable", "unknown"],
)
async def test_the_forecast_follows_the_entity_without_waiting(
    hass: HomeAssistant,
    config_entry: MockConfigEntry,
    freezer: FrozenDateTimeFactory,
    before: str | None,
) -> None:
    weather = FakeWeather(hass)
    if before is not None:
        hass.states.async_set(ENTITY, before)
    await set_up(hass, config_entry, freezer)
    forecast = config_entry.runtime_data.coordinator.forecast
    assert forecast.failures == 1
    assert forecast.next_refresh == NOON + FORECAST_RETRIES[0]

    # Not ready yet: no fetch.
    hass.states.async_set(ENTITY, "unknown")
    await hass.async_block_till_done(wait_background_tasks=True)
    assert len(weather.calls) == 1

    await appear(hass, weather, "sunny")
    assert len(weather.calls) == 2
    assert forecast.failures == 0
    assert hass.states.get(GHI).attributes["forecast_age"] == 0
    assert float(hass.states.get(REMAINING).state) > 0
    # One refresh, at the hourly slot; the retry is gone.
    slot = forecast.next_refresh
    assert timedelta(minutes=30) <= slot - NOON < timedelta(minutes=90)
    await move(hass, freezer, NOON + FORECAST_RETRIES[0])
    assert len(weather.calls) == 2
    await move(hass, freezer, slot)
    assert len(weather.calls) == 3


async def test_an_available_entity_is_not_watched(
    hass: HomeAssistant,
    config_entry: MockConfigEntry,
    freezer: FrozenDateTimeFactory,
    weather: FakeWeather,
) -> None:
    hass.states.async_set(ENTITY, "sunny")
    await set_up(hass, config_entry, freezer)
    hass.states.async_set(ENTITY, "cloudy")
    hass.states.async_set(ENTITY, "unavailable")
    hass.states.async_set(ENTITY, "sunny")
    await hass.async_block_till_done(wait_background_tasks=True)
    assert len(weather.calls) == 1


async def test_entries_without_global_radiation_keep_the_old_forecast(
    hass: HomeAssistant,
    config_entry: MockConfigEntry,
    freezer: FrozenDateTimeFactory,
    weather: FakeWeather,
) -> None:
    await set_up(hass, config_entry, freezer)
    forecast = config_entry.runtime_data.coordinator.forecast
    before = forecast.intervals()

    weather.forecasts[ENTITY] = entries(NOON + 2 * HOUR, 24, radiation=None)
    await move(hass, freezer, forecast.next_refresh)

    assert forecast.failures == 1
    assert forecast.intervals() == before
    assert hass.states.get(GHI).attributes["forecast_age"] > 0
    assert float(hass.states.get(REMAINING).state) > 0


async def test_a_failure_of_an_available_entity_waits_for_the_retry(
    hass: HomeAssistant,
    config_entry: MockConfigEntry,
    freezer: FrozenDateTimeFactory,
    weather: FakeWeather,
) -> None:
    for entry in weather.forecasts[ENTITY]:
        del entry["diffuse_radiation"]
    hass.states.async_set(ENTITY, "sunny")
    await set_up(hass, config_entry, freezer)
    hass.states.async_set(ENTITY, "cloudy")
    await hass.async_block_till_done(wait_background_tasks=True)
    assert len(weather.calls) == 1
    assert config_entry.runtime_data.coordinator.forecast.failures == 1


async def test_unload_stops_waiting_for_the_entity(
    hass: HomeAssistant,
    config_entry: MockConfigEntry,
    freezer: FrozenDateTimeFactory,
) -> None:
    weather = FakeWeather(hass)
    await set_up(hass, config_entry, freezer)
    assert await hass.config_entries.async_unload(config_entry.entry_id)
    await hass.async_block_till_done()

    await appear(hass, weather, "sunny")
    await move(hass, freezer, NOON + timedelta(hours=2))
    assert len(weather.calls) == 1


def forecast_logs(caplog: pytest.LogCaptureFixture) -> list[logging.LogRecord]:
    return [r for r in caplog.records if "Forecast not updated" in r.getMessage()]


async def test_a_missing_entity_is_no_warning_while_starting(
    hass: HomeAssistant,
    config_entry: MockConfigEntry,
    freezer: FrozenDateTimeFactory,
    caplog: pytest.LogCaptureFixture,
) -> None:
    FakeWeather(hass)
    hass.set_state(CoreState.starting)
    with caplog.at_level(logging.DEBUG):
        await set_up(hass, config_entry, freezer)
        hass.set_state(CoreState.running)
        assert config_entry.runtime_data.coordinator.forecast.failures == 1
        assert [r.levelno for r in forecast_logs(caplog)] == [logging.DEBUG]

        # After the start the entity is still missing: that is worth a warning.
        await move(hass, freezer, NOON + FORECAST_RETRIES[0])
        await move(hass, freezer, NOON + FORECAST_RETRIES[0] + FORECAST_RETRIES[1])
    levels = [r.levelno for r in forecast_logs(caplog)]
    assert levels == [logging.DEBUG, logging.WARNING, logging.DEBUG]


# --- across a restart ---


def stored(intervals: list[Interval], source: str = SOURCE_METEOSWISS) -> dict:
    """What the store of the entry holds of a forecast."""
    return {
        "source": source,
        "intervals": [
            [i.start.isoformat(), i.end.isoformat(), i.global_, i.diffuse]
            for i in intervals
        ],
    }


def store(hass_storage: dict, entry: MockConfigEntry, forecast: dict) -> None:
    key = f"{DOMAIN}.{entry.entry_id}"
    hass_storage[key] = {
        "version": STORAGE_VERSION,
        "minor_version": 1,
        "key": key,
        "data": {"forecast": forecast},
    }


def today(hass: HomeAssistant) -> str:
    return hass.states.get(TODAY).state


async def test_without_a_stored_forecast_today_stays_a_gap(
    hass: HomeAssistant,
    config_entry: MockConfigEntry,
    freezer: FrozenDateTimeFactory,
    weather: FakeWeather,
) -> None:
    await hass.config.async_set_time_zone(TIME_ZONE)
    await set_up(hass, config_entry, freezer)
    # The morning is daylight the forecast does not cover: unknown, never 0.
    assert today(hass) == "unknown"
    assert float(hass.states.get(REMAINING).state) > 0


async def test_today_survives_a_restart_at_noon(
    hass: HomeAssistant,
    config_entry: MockConfigEntry,
    freezer: FrozenDateTimeFactory,
    weather: FakeWeather,
) -> None:
    await hass.config.async_set_time_zone(TIME_ZONE)
    weather.forecasts[ENTITY] = entries(MORNING + HOUR, 46)
    await set_up(hass, config_entry, freezer, MORNING)
    shine(hass, NOON, 700, 90)
    freezer.move_to(NOON)
    async_fire_time_changed(hass, NOON)
    await hass.async_block_till_done(wait_background_tasks=True)
    before = float(today(hass))
    assert before > 0

    assert await hass.config_entries.async_unload(config_entry.entry_id)
    await hass.async_block_till_done()
    # After the restart the source starts at the running hour.
    weather.forecasts[ENTITY] = entries(NOON + HOUR, 24)
    assert await hass.config_entries.async_setup(config_entry.entry_id)
    await hass.async_block_till_done(wait_background_tasks=True)

    forecast = config_entry.runtime_data.coordinator.forecast
    assert forecast.intervals()[0].start == MORNING
    assert hass.states.get(GHI).attributes["forecast_age"] == 0
    assert float(today(hass)) == pytest.approx(before)


@pytest.mark.parametrize(
    "forecast",
    [
        stored(parse(entries(MORNING + HOUR, 10)), SOURCE_OPEN_METEO),
        stored(parse(entries(NOON - timedelta(days=2), 24))),
        {"source": SOURCE_METEOSWISS, "intervals": [["noon", "later", 1, 1]]},
    ],
    ids=["another source", "older than a day", "unreadable"],
)
async def test_a_stored_forecast_that_does_not_fit_is_dropped(
    hass: HomeAssistant,
    config_entry: MockConfigEntry,
    freezer: FrozenDateTimeFactory,
    weather: FakeWeather,
    hass_storage: dict,
    forecast: dict,
) -> None:
    await hass.config.async_set_time_zone(TIME_ZONE)
    store(hass_storage, config_entry, forecast)
    await set_up(hass, config_entry, freezer)

    assert config_entry.runtime_data.coordinator.forecast.intervals()[0].start == NOON
    assert today(hass) == "unknown"


async def test_a_store_without_its_time_is_read_without_an_age(
    hass: HomeAssistant,
    config_entry: MockConfigEntry,
    freezer: FrozenDateTimeFactory,
    hass_storage: dict,
) -> None:
    # Stores written before the time of the fetch was kept have no "updated".
    # The entity is not there yet: the first fetch fails.
    FakeWeather(hass)
    morning = parse(entries(MORNING + HOUR, 22))
    store(hass_storage, config_entry, stored(morning))
    await set_up(hass, config_entry, freezer)

    forecast = config_entry.runtime_data.coordinator.forecast
    assert forecast.failures == 1
    assert forecast.intervals() == morning
    assert forecast.updated is None
    assert hass.states.get(GHI).attributes["forecast_age"] is None
    assert today(hass) == "unknown"


async def test_an_old_integration_is_named_in_the_error(
    hass: HomeAssistant,
    config_entry: MockConfigEntry,
    freezer: FrozenDateTimeFactory,
    weather: FakeWeather,
) -> None:
    for entry in weather.forecasts[ENTITY]:
        del entry["diffuse_radiation"]
    await set_up(hass, config_entry, freezer)
    error = config_entry.runtime_data.coordinator.forecast.last_error
    assert "update the MeteoSwiss integration" in error


async def test_diagnostics_hide_the_weather_entity(
    hass: HomeAssistant,
    config_entry: MockConfigEntry,
    freezer: FrozenDateTimeFactory,
    weather: FakeWeather,
) -> None:
    await set_up(hass, config_entry, freezer)
    result = json.loads(
        json.dumps(
            await async_get_config_entry_diagnostics(hass, config_entry),
            cls=ExtendedJSONEncoder,
        )
    )
    assert CONF_WEATHER_ENTITY in TO_REDACT
    assert ENTITY not in json.dumps(result)
    assert result["entry"]["options"][CONF_WEATHER_ENTITY] == "**REDACTED**"
    assert result["forecast"]["source"] == SOURCE_METEOSWISS
    assert result["forecast"]["intervals"] == 96


# --- options ---


async def test_options_ask_for_the_weather_entity_and_switch_back(
    hass: HomeAssistant, sunny_plant: MockConfigEntry
) -> None:
    with (
        patch(FETCH, AsyncMock(return_value=[])) as meteoswiss,
        patch(OPEN_METEO, AsyncMock(return_value=[])) as open_meteo,
    ):
        result = await hass.config_entries.options.async_init(sunny_plant.entry_id)
        result = await hass.config_entries.options.async_configure(
            result["flow_id"], {CONF_FORECAST_SOURCE: SOURCE_METEOSWISS}
        )
        assert result["type"] is FlowResultType.FORM
        assert result["step_id"] == "meteoswiss"

        result = await hass.config_entries.options.async_configure(
            result["flow_id"], {CONF_WEATHER_ENTITY: ENTITY}
        )
        assert result["type"] is FlowResultType.CREATE_ENTRY
        await hass.async_block_till_done(wait_background_tasks=True)

        assert sunny_plant.options[CONF_FORECAST_SOURCE] == SOURCE_METEOSWISS
        assert sunny_plant.options[CONF_WEATHER_ENTITY] == ENTITY
        assert sunny_plant.state is ConfigEntryState.LOADED
        forecast = sunny_plant.runtime_data.coordinator.forecast
        assert forecast.source == SOURCE_METEOSWISS
        meteoswiss.assert_awaited_once_with(hass, ENTITY)
        open_meteo.assert_not_called()

        # And back: Open-Meteo, without a weather entity left behind.
        result = await hass.config_entries.options.async_init(sunny_plant.entry_id)
        result = await hass.config_entries.options.async_configure(
            result["flow_id"], {CONF_FORECAST_SOURCE: SOURCE_OPEN_METEO}
        )
        assert result["type"] is FlowResultType.CREATE_ENTRY
        await hass.async_block_till_done(wait_background_tasks=True)

    assert sunny_plant.options[CONF_FORECAST_SOURCE] == SOURCE_OPEN_METEO
    assert CONF_WEATHER_ENTITY not in sunny_plant.options
    assert sunny_plant.runtime_data.coordinator.forecast.source == SOURCE_OPEN_METEO
    open_meteo.assert_awaited_once()
    meteoswiss.assert_awaited_once()


async def test_options_need_a_weather_entity(
    hass: HomeAssistant, sunny_plant: MockConfigEntry
) -> None:
    result = await hass.config_entries.options.async_init(sunny_plant.entry_id)
    result = await hass.config_entries.options.async_configure(
        result["flow_id"], {CONF_FORECAST_SOURCE: SOURCE_METEOSWISS}
    )
    schema = result["data_schema"].schema
    (key,) = schema
    assert key == CONF_WEATHER_ENTITY
    # Required without a default, or the form could not be left empty.
    assert isinstance(key, vol.Required)
    assert key.default is vol.UNDEFINED
    selector = schema[key].config
    assert selector["domain"] == ["weather"]
    assert selector["integration"] == "meteoswiss_weather"
