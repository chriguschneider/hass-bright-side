"""The light against a weather station, as the user sees it (ADR-0010)."""

from __future__ import annotations

import json
from datetime import timedelta
from unittest.mock import patch

import pytest
from freezegun.api import FrozenDateTimeFactory
from homeassistant.components.diagnostics import REDACTED
from homeassistant.core import HomeAssistant
from homeassistant.data_entry_flow import FlowResultType
from homeassistant.helpers.json import ExtendedJSONEncoder
from pytest_homeassistant_custom_component.common import (
    MockConfigEntry,
    async_fire_time_changed,
)

from custom_components.bright_side.const import CONF_STATION
from custom_components.bright_side.diagnostics import (
    async_get_config_entry_diagnostics,
)

from .conftest import shine
from .synthetic import NOON
from .test_entities import tick, value

STATION = "sensor.invented_station_global_radiation"
WM2 = {"unit_of_measurement": "W/m²"}
TODAY = "sensor.bright_side_difference_to_the_station_today"
YESTERDAY = "sensor.bright_side_difference_to_the_station_yesterday"
GHI = "sensor.bright_side_global_horizontal_irradiance"


@pytest.fixture
async def station_plant(
    hass: HomeAssistant, config_entry: MockConfigEntry, freezer: FrozenDateTimeFactory
) -> MockConfigEntry:
    """The plant with a station, set up an hour before noon."""
    hass.config_entries.async_update_entry(
        config_entry, options={**config_entry.options, CONF_STATION: STATION}
    )
    start = NOON - timedelta(hours=1)
    freezer.move_to(start)
    shine(hass, start, 700, 90)
    # Already there at the start: its hour is unknown, so it is not compared.
    hass.states.async_set(STATION, "123", WM2)
    assert await hass.config_entries.async_setup(config_entry.entry_id)
    await hass.async_block_till_done()
    return config_entry


async def run_to_noon(hass: HomeAssistant, freezer: FrozenDateTimeFactory) -> float:
    """Let the twin measure until noon; return its mean global light."""
    readings = []
    now = NOON - timedelta(hours=1)
    while now < NOON:
        now += timedelta(minutes=2)
        shine(hass, now, 700, 90)
        await tick(hass, freezer, now)
        readings.append(value(hass, GHI))
    return sum(readings) / len(readings)


async def test_difference_of_today(
    hass: HomeAssistant, station_plant: MockConfigEntry, freezer: FrozenDateTimeFactory
) -> None:
    assert hass.states.get(TODAY).state == "unknown"
    assert hass.states.get(TODAY).attributes["hours"] == 0

    mean = await run_to_noon(hass, freezer)
    later = NOON + timedelta(minutes=20)
    freezer.move_to(later)
    # The station's value of 11 to 12 arrives after noon; an open card sees
    # it at once, without waiting for the next update.
    hass.states.async_set(STATION, f"{mean / 1.25:.1f}", WM2)
    await hass.async_block_till_done()

    today = hass.states.get(TODAY)
    assert today.attributes["hours"] == 1
    assert float(today.state) == pytest.approx(25, abs=0.5)
    assert hass.states.get(YESTERDAY).state == "unknown"


async def test_unreadable_station_is_left_out(
    hass: HomeAssistant, station_plant: MockConfigEntry, freezer: FrozenDateTimeFactory
) -> None:
    await run_to_noon(hass, freezer)
    freezer.move_to(NOON + timedelta(minutes=20))
    hass.states.async_set(STATION, "unavailable")
    await hass.async_block_till_done()
    hass.states.async_set(STATION, "40", {"unit_of_measurement": "BTU/(h⋅ft²)"})
    await hass.async_block_till_done()

    assert hass.states.get(TODAY).attributes["hours"] == 0


async def test_without_station_no_sensors(
    hass: HomeAssistant, sunny_plant: MockConfigEntry
) -> None:
    assert sunny_plant.runtime_data.coordinator.station is None
    assert hass.states.get(TODAY) is None


async def test_station_is_an_option(
    hass: HomeAssistant, sunny_plant: MockConfigEntry
) -> None:
    result = await hass.config_entries.options.async_init(sunny_plant.entry_id)
    result = await hass.config_entries.options.async_configure(
        result["flow_id"], {CONF_STATION: STATION}
    )
    assert result["type"] is FlowResultType.CREATE_ENTRY
    await hass.async_block_till_done()

    assert sunny_plant.options[CONF_STATION] == STATION
    assert sunny_plant.runtime_data.coordinator.station is not None
    assert hass.states.get(TODAY) is not None


async def test_diagnostics_hide_the_station(
    hass: HomeAssistant, station_plant: MockConfigEntry
) -> None:
    result = json.loads(
        json.dumps(
            await async_get_config_entry_diagnostics(hass, station_plant),
            cls=ExtendedJSONEncoder,
        )
    )
    assert result["entry"]["options"][CONF_STATION] == REDACTED
    assert STATION not in json.dumps(result)
    assert result["coordinator"]["data"]["station"]["today"]["hours"] == 0


async def test_station_does_not_postpone_the_regular_update(
    hass: HomeAssistant, station_plant: MockConfigEntry, freezer: FrozenDateTimeFactory
) -> None:
    coordinator = station_plant.runtime_data.coordinator
    start = NOON - timedelta(hours=1)
    shine(hass, start, 700, 90)
    with patch.object(
        coordinator, "_async_update_data", wraps=coordinator._async_update_data
    ) as update:
        now = start
        # The station reports every minute, twice as often as the interval,
        # while the panel readings stay the same.
        for _ in range(120):
            now += timedelta(minutes=1)
            freezer.move_to(now)
            hass.states.async_set(STATION, "100", WM2)
            async_fire_time_changed(hass, now)
            await hass.async_block_till_done(wait_background_tasks=True)

    assert update.await_count >= 55
    assert coordinator.last_update_success
