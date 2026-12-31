"""The weather source beside the measurement (ADR-0005, ADR-0006), no network."""

from __future__ import annotations

import asyncio
import json
import logging
from collections.abc import AsyncIterator
from datetime import datetime, timedelta
from unittest.mock import AsyncMock, patch

import pytest
from freezegun.api import FrozenDateTimeFactory
from homeassistant.core import HomeAssistant
from homeassistant.helpers.json import ExtendedJSONEncoder
from pytest_homeassistant_custom_component.common import (
    MockConfigEntry,
    async_fire_time_changed,
)

from custom_components.bright_side.const import (
    CONF_FORECAST_SOURCE,
    DOMAIN,
    SOURCE_OPEN_METEO,
)
from custom_components.bright_side.coordinator import (
    FORECAST_INTERVAL,
    FORECAST_RETRIES,
    ForecastUpdater,
)
from custom_components.bright_side.diagnostics import (
    TO_REDACT,
    async_get_config_entry_diagnostics,
)
from custom_components.bright_side.sources import (
    Interval,
    SourceFormatError,
    SourceRateLimited,
    SourceUnavailable,
)
from custom_components.bright_side.sources.open_meteo import URL

from .conftest import shine
from .synthetic import LATITUDE, LONGITUDE, NOON

FETCH = "custom_components.bright_side.sources.open_meteo.async_fetch"
GHI = "sensor.bright_side_global_horizontal_irradiance"
DNI = "sensor.bright_side_direct_normal_irradiance"
REMAINING = "sensor.bright_side_forecast_energy_remaining_today"
STEP = timedelta(minutes=15)


def intervals(start: datetime, hours: int) -> list[Interval]:
    """An even, invented forecast; only the times matter here."""
    return [
        Interval(start + STEP * n, start + STEP * (n + 1), 500.0, 100.0)
        for n in range(hours * 4)
    ]


@pytest.fixture
def fetch() -> AsyncIterator[AsyncMock]:
    with patch(FETCH, AsyncMock(return_value=intervals(NOON, 24))) as mock:
        yield mock


@pytest.fixture
async def forecast_plant(
    hass: HomeAssistant,
    config_entry: MockConfigEntry,
    freezer: FrozenDateTimeFactory,
    fetch: AsyncMock,
) -> MockConfigEntry:
    """The sunny plant with Open-Meteo chosen, set up."""
    hass.config_entries.async_update_entry(
        config_entry,
        options={**config_entry.options, CONF_FORECAST_SOURCE: SOURCE_OPEN_METEO},
    )
    freezer.move_to(NOON)
    shine(hass, NOON, 700, 90)
    assert await hass.config_entries.async_setup(config_entry.entry_id)
    await hass.async_block_till_done(wait_background_tasks=True)
    return config_entry


def updater(entry: MockConfigEntry) -> ForecastUpdater:
    forecast = entry.runtime_data.coordinator.forecast
    assert forecast is not None
    return forecast


async def move(hass: HomeAssistant, freezer: FrozenDateTimeFactory, when) -> None:
    freezer.move_to(when)
    async_fire_time_changed(hass, when)
    await hass.async_block_till_done(wait_background_tasks=True)


def forecast_age(hass: HomeAssistant) -> int | None:
    return hass.states.get(GHI).attributes["forecast_age"]


async def test_no_source_sends_no_request(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
    fetch: AsyncMock,
    sunny_plant: MockConfigEntry,
) -> None:
    assert sunny_plant.runtime_data.coordinator.forecast is None
    await move(hass, freezer, NOON + timedelta(hours=3))

    fetch.assert_not_called()
    assert "forecast_age" not in hass.states.get(GHI).attributes


async def test_open_meteo_fetches_at_setup_with_the_location(
    hass: HomeAssistant, forecast_plant: MockConfigEntry, fetch: AsyncMock
) -> None:
    fetch.assert_awaited_once()
    _session, latitude, longitude = fetch.await_args.args
    # Rounding is the source's job (ADR-0006); the coordinator hands it over.
    assert (latitude, longitude) == (LATITUDE, LONGITUDE)
    assert forecast_age(hass) == 0
    forecast = updater(forecast_plant)
    assert len(forecast.intervals(NOON)) == 96
    due = forecast.next_refresh - NOON
    assert timedelta(minutes=30) <= due < timedelta(minutes=90)


async def test_age_grows_with_the_measurement(
    hass: HomeAssistant,
    forecast_plant: MockConfigEntry,
    freezer: FrozenDateTimeFactory,
) -> None:
    await move(hass, freezer, NOON + timedelta(minutes=20))
    assert forecast_age(hass) == 20


async def test_refreshes_hourly_at_the_same_minute(
    hass: HomeAssistant,
    forecast_plant: MockConfigEntry,
    freezer: FrozenDateTimeFactory,
    fetch: AsyncMock,
) -> None:
    forecast = updater(forecast_plant)
    first = forecast.next_refresh
    await move(hass, freezer, first)
    assert fetch.await_count == 2
    assert forecast.next_refresh == first + FORECAST_INTERVAL
    assert forecast_age(hass) == 0


async def test_new_forecast_does_not_move_the_next_update(
    hass: HomeAssistant,
    forecast_plant: MockConfigEntry,
    freezer: FrozenDateTimeFactory,
) -> None:
    coordinator = forecast_plant.runtime_data.coordinator
    with patch.object(
        coordinator, "_async_update_data", wraps=coordinator._async_update_data
    ) as update:
        freezer.move_to(NOON + timedelta(seconds=100))
        coordinator._forecast_updated()
        await hass.async_block_till_done()
        assert update.await_count == 0

        await move(hass, freezer, NOON + timedelta(minutes=2, seconds=10))
        assert update.await_count == 1


async def test_failure_keeps_the_forecast_and_the_measurement(
    hass: HomeAssistant,
    forecast_plant: MockConfigEntry,
    freezer: FrozenDateTimeFactory,
    fetch: AsyncMock,
) -> None:
    coordinator = forecast_plant.runtime_data.coordinator
    forecast = updater(forecast_plant)
    fetch.side_effect = SourceUnavailable("Open-Meteo answered HTTP 503")

    failed = forecast.next_refresh
    # The sensors report the light of the new time: whether the measurement
    # recalculates before or after the failed refresh depends on the order of
    # timers, not on this code.
    shine(hass, failed, 700, 90)
    await move(hass, freezer, failed)

    assert forecast.failures == 1
    assert forecast.last_error == "Open-Meteo answered HTTP 503"
    assert forecast.intervals(failed)
    assert forecast_age(hass) == int((failed - NOON).total_seconds() // 60)
    # The measurement goes on as before.
    assert coordinator.last_update_success
    assert float(hass.states.get(DNI).state) == pytest.approx(700, abs=5)
    assert hass.states.get("binary_sensor.bright_side_irradiance_valid").state == "on"


async def test_backoff_after_failures_then_hourly(
    hass: HomeAssistant,
    forecast_plant: MockConfigEntry,
    freezer: FrozenDateTimeFactory,
    fetch: AsyncMock,
) -> None:
    forecast = updater(forecast_plant)
    fetch.side_effect = SourceFormatError("Open-Meteo answer has no minutely_15 block")

    when = forecast.next_refresh
    for retry in FORECAST_RETRIES:
        await move(hass, freezer, when)
        assert forecast.next_refresh == when + retry
        when = forecast.next_refresh
    await move(hass, freezer, when)
    assert forecast.failures == len(FORECAST_RETRIES) + 1
    # Back to the hourly slot of this installation.
    assert timedelta(minutes=30) <= forecast.next_refresh - when < timedelta(minutes=90)

    fetch.side_effect = None
    await move(hass, freezer, forecast.next_refresh)
    assert forecast.failures == 0
    assert forecast.last_error is None
    assert forecast_age(hass) == 0


async def test_rate_limit_waits_an_hour(
    hass: HomeAssistant,
    forecast_plant: MockConfigEntry,
    freezer: FrozenDateTimeFactory,
    fetch: AsyncMock,
) -> None:
    forecast = updater(forecast_plant)
    fetch.side_effect = SourceRateLimited("Open-Meteo answered HTTP 429 (rate limit)")
    when = forecast.next_refresh
    await move(hass, freezer, when)
    assert forecast.next_refresh == when + FORECAST_INTERVAL


async def test_forecast_runs_out_after_its_last_interval(
    hass: HomeAssistant,
    config_entry: MockConfigEntry,
    freezer: FrozenDateTimeFactory,
    fetch: AsyncMock,
) -> None:
    fetch.return_value = intervals(NOON, 1)
    hass.config_entries.async_update_entry(
        config_entry,
        options={**config_entry.options, CONF_FORECAST_SOURCE: SOURCE_OPEN_METEO},
    )
    freezer.move_to(NOON)
    shine(hass, NOON, 700, 90)
    assert await hass.config_entries.async_setup(config_entry.entry_id)
    await hass.async_block_till_done(wait_background_tasks=True)
    assert forecast_age(hass) == 0

    fetch.side_effect = SourceUnavailable("Open-Meteo could not be reached")
    await move(hass, freezer, NOON + timedelta(minutes=61))
    assert updater(config_entry).intervals(NOON + timedelta(minutes=61)) == []
    assert forecast_age(hass) is None


async def test_first_fetch_fails_without_harm(
    hass: HomeAssistant,
    config_entry: MockConfigEntry,
    freezer: FrozenDateTimeFactory,
    fetch: AsyncMock,
) -> None:
    fetch.side_effect = SourceUnavailable("Open-Meteo did not answer within 30 seconds")
    hass.config_entries.async_update_entry(
        config_entry,
        options={**config_entry.options, CONF_FORECAST_SOURCE: SOURCE_OPEN_METEO},
    )
    freezer.move_to(NOON)
    shine(hass, NOON, 700, 90)
    assert await hass.config_entries.async_setup(config_entry.entry_id)
    await hass.async_block_till_done(wait_background_tasks=True)

    assert float(hass.states.get(DNI).state) == pytest.approx(700, abs=1)
    assert forecast_age(hass) is None
    assert updater(config_entry).next_refresh == NOON + FORECAST_RETRIES[0]


async def test_unload_cancels_the_next_refresh(
    hass: HomeAssistant,
    forecast_plant: MockConfigEntry,
    freezer: FrozenDateTimeFactory,
    fetch: AsyncMock,
) -> None:
    due = updater(forecast_plant).next_refresh
    assert await hass.config_entries.async_unload(forecast_plant.entry_id)
    await move(hass, freezer, due + timedelta(minutes=1))
    fetch.assert_awaited_once()


async def test_the_last_day_is_stored_and_restored(
    hass: HomeAssistant,
    forecast_plant: MockConfigEntry,
    freezer: FrozenDateTimeFactory,
    fetch: AsyncMock,
    hass_storage: dict,
) -> None:
    later = NOON + timedelta(hours=25)
    freezer.move_to(later)
    assert await hass.config_entries.async_unload(forecast_plant.entry_id)
    await hass.async_block_till_done()
    saved = hass_storage[f"{DOMAIN}.{forecast_plant.entry_id}"]["data"]["forecast"]
    assert saved["source"] == SOURCE_OPEN_METEO
    # Only what ended within the last day; the first hour is older.
    assert len(saved["intervals"]) == 92

    fetch.side_effect = SourceUnavailable("Open-Meteo could not be reached")
    assert await hass.config_entries.async_setup(forecast_plant.entry_id)
    await hass.async_block_till_done(wait_background_tasks=True)
    forecast = updater(forecast_plant)
    assert forecast.intervals() == intervals(NOON, 24)[4:]
    assert forecast_age(hass) is None


async def test_an_unexpected_error_is_retried_and_keeps_the_values(
    hass: HomeAssistant,
    forecast_plant: MockConfigEntry,
    freezer: FrozenDateTimeFactory,
    fetch: AsyncMock,
    caplog: pytest.LogCaptureFixture,
) -> None:
    forecast = updater(forecast_plant)
    before = forecast.intervals()
    # A foreign message may name the request; none of it reaches the log.
    fetch.side_effect = KeyError(f"{URL}?latitude={LATITUDE}")

    failed = forecast.next_refresh
    with caplog.at_level(logging.DEBUG):
        await move(hass, freezer, failed)
        assert forecast.failures == 1
        assert forecast.last_error == "Unexpected error (KeyError)"
        assert forecast.next_refresh == failed + FORECAST_RETRIES[0]
        assert forecast.intervals() == before
        assert forecast_age(hass) == int((failed - NOON).total_seconds() // 60)

        # A second one is no second traceback.
        await move(hass, freezer, forecast.next_refresh)
    assert forecast.failures == 2
    logged = [r for r in caplog.records if "Forecast not updated" in r.getMessage()]
    assert [r.levelno for r in logged] == [logging.ERROR, logging.DEBUG]
    # The frames, to find the cause.
    assert "async_refresh" in logged[0].getMessage()
    for secret in (URL, "open-meteo.com", str(LATITUDE), f"{LATITUDE:.2f}"):
        assert secret not in caplog.text

    fetch.side_effect = None
    await move(hass, freezer, forecast.next_refresh)
    assert forecast.failures == 0
    assert forecast.last_error is None
    assert forecast_age(hass) == 0


async def test_cancelling_the_fetch_is_not_swallowed(
    hass: HomeAssistant, forecast_plant: MockConfigEntry, fetch: AsyncMock
) -> None:
    forecast = updater(forecast_plant)
    fetch.side_effect = asyncio.CancelledError
    with pytest.raises(asyncio.CancelledError):
        await forecast.async_refresh()
    assert forecast.failures == 0


async def test_a_restart_without_internet_shows_the_stored_forecast(
    hass: HomeAssistant,
    forecast_plant: MockConfigEntry,
    freezer: FrozenDateTimeFactory,
    fetch: AsyncMock,
    hass_storage: dict,
) -> None:
    later = NOON + timedelta(hours=2)
    freezer.move_to(later)
    shine(hass, later, 700, 90)
    assert await hass.config_entries.async_unload(forecast_plant.entry_id)
    await hass.async_block_till_done()

    fetch.side_effect = SourceUnavailable("Open-Meteo could not be reached")
    assert await hass.config_entries.async_setup(forecast_plant.entry_id)
    await hass.async_block_till_done(wait_background_tasks=True)

    forecast = updater(forecast_plant)
    assert forecast.failures == 1
    assert forecast.updated == NOON
    # The true age, not a fresh forecast and not none at all.
    assert forecast_age(hass) == 120
    assert float(hass.states.get(REMAINING).state) > 0

    # Once its last interval has passed, it is gone.
    end = NOON + timedelta(hours=24, minutes=1)
    shine(hass, end, 700, 90)
    await move(hass, freezer, end)
    assert forecast_age(hass) is None
    assert hass.states.get(REMAINING).state == "unknown"


async def test_diagnostics_hide_coordinates_and_url(
    hass: HomeAssistant, forecast_plant: MockConfigEntry
) -> None:
    result = json.loads(
        json.dumps(
            await async_get_config_entry_diagnostics(hass, forecast_plant),
            cls=ExtendedJSONEncoder,
        )
    )

    text = json.dumps(result)
    for secret in (str(LATITUDE), f"{LATITUDE:.2f}", URL, "open-meteo.com"):
        assert secret not in text
    assert {"latitude", "longitude", "url"} <= TO_REDACT
    forecast = result["forecast"]
    assert forecast["source"] == SOURCE_OPEN_METEO
    assert forecast["intervals"] == 96
    assert forecast["failures"] == 0
    assert result["coordinator"]["data"]["forecast_age"] == 0
    # The power curve tells sunrise and sunset, and with them the place.
    energy = result["coordinator"]["data"]["forecast_energy"]
    assert "today_curve" not in energy
    assert "tomorrow_curve" not in energy
    assert "remaining_today" in energy


async def test_diagnostics_without_source(
    hass: HomeAssistant, sunny_plant: MockConfigEntry
) -> None:
    result = await async_get_config_entry_diagnostics(hass, sunny_plant)
    assert result["forecast"] is None
