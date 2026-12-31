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
from homeassistant.helpers import device_registry as dr
from homeassistant.helpers import entity_registry as er
from homeassistant.helpers.json import ExtendedJSONEncoder
from pytest_homeassistant_custom_component.common import (
    MockConfigEntry,
    async_fire_time_changed,
)

from custom_components.bright_side.const import (
    CONF_STATION,
    CONF_STATION_CADENCE,
    STATION_HOURLY,
    STATION_SEVERAL,
)
from custom_components.bright_side.diagnostics import (
    async_get_config_entry_diagnostics,
)
from custom_components.bright_side.engine.station import BUCKET

from .conftest import shine
from .synthetic import NOON
from .test_entities import tick, value

METEOSWISS = "meteoswiss_weather"
STATION = "sensor.invented_station_global_radiation"
MEASURED = "sensor.invented_station_measurement_time"
WM2 = {"unit_of_measurement": "W/m²"}
TODAY = "sensor.bright_side_difference_to_the_station_today"
YESTERDAY = "sensor.bright_side_difference_to_the_station_yesterday"
GHI = "sensor.bright_side_global_horizontal_irradiance"


async def set_up(
    hass: HomeAssistant,
    config_entry: MockConfigEntry,
    freezer: FrozenDateTimeFactory,
    cadence: str,
) -> MockConfigEntry:
    """The plant with a station, set up an hour before noon."""
    hass.config_entries.async_update_entry(
        config_entry,
        options={
            **config_entry.options,
            CONF_STATION: STATION,
            CONF_STATION_CADENCE: cadence,
        },
    )
    start = NOON - timedelta(hours=1)
    freezer.move_to(start)
    shine(hass, start, 700, 90)
    # Already there at the start: without a measurement time it is not compared.
    hass.states.async_set(STATION, "123", WM2)
    assert await hass.config_entries.async_setup(config_entry.entry_id)
    await hass.async_block_till_done()
    return config_entry


@pytest.fixture
async def station_plant(
    hass: HomeAssistant, config_entry: MockConfigEntry, freezer: FrozenDateTimeFactory
) -> MockConfigEntry:
    """The plant with an hourly station."""
    return await set_up(hass, config_entry, freezer, STATION_HOURLY)


@pytest.fixture
async def meteoswiss_plant(
    hass: HomeAssistant, config_entry: MockConfigEntry, freezer: FrozenDateTimeFactory
) -> MockConfigEntry:
    """The plant with a station of the MeteoSwiss integration and its time."""
    station_entry = MockConfigEntry(domain=METEOSWISS)
    station_entry.add_to_hass(hass)
    device = dr.async_get(hass).async_get_or_create(
        config_entry_id=station_entry.entry_id, identifiers={(METEOSWISS, "invented")}
    )
    registry = er.async_get(hass)
    for unique_id, object_id, device_class in (
        ("invented_radiation", STATION.split(".")[1], "irradiance"),
        ("invented_time", MEASURED.split(".")[1], "timestamp"),
        # Another sensor of the same station that is no timestamp.
        ("invented_temperature", "invented_station_temperature", "temperature"),
    ):
        registry.async_get_or_create(
            "sensor",
            METEOSWISS,
            unique_id,
            suggested_object_id=object_id,
            device_id=device.id,
            config_entry=station_entry,
            original_device_class=device_class,
        )
    # Measured at 10:50, already there: its time is known, so it counts.
    hass.states.async_set(MEASURED, measured_at(-1))
    return await set_up(hass, config_entry, freezer, STATION_SEVERAL)


def measured_at(bucket: int) -> str:
    """The measurement time of the ten minutes that end bucket * 10 min after 11."""
    return (NOON - timedelta(hours=1) + bucket * BUCKET).isoformat()


async def report_means(hass: HomeAssistant, mean: float, time_first: bool) -> None:
    """The six ten-minute means of 11 to 12, a quarter of the light below the twin."""
    for bucket in range(1, 7):
        writes = [
            (STATION, f"{mean / 1.25:.1f}", WM2),
            (MEASURED, measured_at(bucket), {}),
        ]
        for entity_id, state, attributes in writes[:: -1 if time_first else 1]:
            hass.states.async_set(entity_id, state, attributes)
        await hass.async_block_till_done()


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


@pytest.mark.parametrize("time_first", [False, True])
async def test_ten_minute_means_with_measurement_time(
    hass: HomeAssistant,
    meteoswiss_plant: MockConfigEntry,
    freezer: FrozenDateTimeFactory,
    time_first: bool,
) -> None:
    coordinator = meteoswiss_plant.runtime_data.coordinator
    assert coordinator._station_time == MEASURED

    mean = await run_to_noon(hass, freezer)
    freezer.move_to(NOON + timedelta(minutes=13))
    # Value and time in either order give the same result.
    await report_means(hass, mean, time_first)

    today = hass.states.get(TODAY)
    assert today.attributes["hours"] == 1
    assert float(today.state) == pytest.approx(25, abs=0.5)


async def test_new_value_waits_for_its_time(
    hass: HomeAssistant,
    meteoswiss_plant: MockConfigEntry,
    freezer: FrozenDateTimeFactory,
) -> None:
    mean = await run_to_noon(hass, freezer)
    await report_means(hass, mean, time_first=False)
    before = hass.states.get(TODAY)

    # A new value with the old time is never paired with it, and the same time
    # written again changes nothing.
    hass.states.async_set(STATION, "9999", WM2)
    await hass.async_block_till_done()
    hass.states.async_set(MEASURED, measured_at(6))
    await hass.async_block_till_done()
    hass.states.async_set(MEASURED, measured_at(6))
    hass.states.async_set(STATION, "8888", WM2)
    await hass.async_block_till_done()

    after = hass.states.get(TODAY)
    assert (after.state, after.attributes) == (before.state, before.attributes)


async def test_missing_ten_minutes_are_left_out(
    hass: HomeAssistant,
    meteoswiss_plant: MockConfigEntry,
    freezer: FrozenDateTimeFactory,
) -> None:
    mean = await run_to_noon(hass, freezer)
    for bucket in (1, 2, 4, 5, 6):
        hass.states.async_set(STATION, f"{mean:.1f}", WM2)
        hass.states.async_set(MEASURED, measured_at(bucket))
        await hass.async_block_till_done()

    today = hass.states.get(TODAY)
    assert today.attributes["hours"] == pytest.approx(50 / 60, abs=0.01)
    assert float(today.state) == pytest.approx(0, abs=0.5)


async def test_live_station_every_minute(
    hass: HomeAssistant, config_entry: MockConfigEntry, freezer: FrozenDateTimeFactory
) -> None:
    await set_up(hass, config_entry, freezer, STATION_SEVERAL)
    assert config_entry.runtime_data.coordinator._station_time is None

    now = NOON - timedelta(hours=1)
    while now < NOON:
        now += timedelta(minutes=1)
        if now.minute % 2 == 0:
            shine(hass, now, 700, 90)
            await tick(hass, freezer, now)
        freezer.move_to(now)
        hass.states.async_set(STATION, f"{value(hass, GHI):.1f}", WM2)
        await hass.async_block_till_done()

    today = hass.states.get(TODAY)
    # The first report only marks the start, so the first ten minutes are out.
    assert today.attributes["hours"] == pytest.approx(50 / 60, abs=0.01)
    assert float(today.state) == pytest.approx(0, abs=0.5)


async def test_restart_in_the_middle_of_the_day(
    hass: HomeAssistant,
    meteoswiss_plant: MockConfigEntry,
    freezer: FrozenDateTimeFactory,
) -> None:
    mean = await run_to_noon(hass, freezer)
    await report_means(hass, mean, time_first=True)
    before = hass.states.get(TODAY)
    assert before.attributes["hours"] == 1

    assert await hass.config_entries.async_reload(meteoswiss_plant.entry_id)
    await hass.async_block_till_done()

    # The value already there was filed before: filing it again changes nothing.
    after = hass.states.get(TODAY)
    assert (after.state, after.attributes) == (before.state, before.attributes)


async def test_diagnostics_hide_both_entities(
    hass: HomeAssistant, meteoswiss_plant: MockConfigEntry
) -> None:
    dump = json.dumps(
        await async_get_config_entry_diagnostics(hass, meteoswiss_plant),
        cls=ExtendedJSONEncoder,
    )
    assert STATION not in dump
    assert MEASURED not in dump


async def test_cadence_is_an_option(
    hass: HomeAssistant, sunny_plant: MockConfigEntry
) -> None:
    result = await hass.config_entries.options.async_init(sunny_plant.entry_id)
    result = await hass.config_entries.options.async_configure(
        result["flow_id"], {CONF_STATION: STATION, CONF_STATION_CADENCE: STATION_HOURLY}
    )
    assert result["type"] is FlowResultType.CREATE_ENTRY
    assert sunny_plant.options[CONF_STATION_CADENCE] == STATION_HOURLY
