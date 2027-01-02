"""House, grid, battery and prices in the options (ADR-0015)."""

from __future__ import annotations

from typing import Any
from unittest.mock import AsyncMock, patch

import pytest
from freezegun.api import FrozenDateTimeFactory
from homeassistant.core import HomeAssistant
from homeassistant.data_entry_flow import FlowResultType
from pytest_homeassistant_custom_component.common import MockConfigEntry

from custom_components.bright_side.config_flow import CHANGE_ENERGY
from custom_components.bright_side.const import (
    CONF_ENERGY,
    CONF_FORECAST_SOURCE,
    CONF_SIDEBAR,
    SOURCE_METEOSWISS,
)
from custom_components.bright_side.energy_dashboard import async_suggestions

MANAGER = "homeassistant.components.energy.data.async_get_manager"
W = {"unit_of_measurement": "W", "device_class": "power"}


async def start(hass: HomeAssistant, entry: MockConfigEntry, **first: Any) -> dict:
    """Open the options and go on to the energy."""
    result = await hass.config_entries.options.async_init(entry.entry_id)
    return await send(hass, result, {CHANGE_ENERGY: True, **first})


async def send(hass: HomeAssistant, result: dict, values: dict[str, Any]) -> dict:
    return await hass.config_entries.options.async_configure(result["flow_id"], values)


def suggested(result: dict) -> dict[str, Any]:
    """What the form is opened with."""
    return {
        str(key): key.description["suggested_value"]
        for key in result["data_schema"].schema
        if key.description and "suggested_value" in key.description
    }


async def test_set_up_changed_and_taken_out_again(
    hass: HomeAssistant, sunny_plant: MockConfigEntry
) -> None:
    hass.states.async_set("sensor.meter", "-1250", {**W, "friendly_name": "Meter"})
    result = await start(hass, sunny_plant)
    assert result["step_id"] == "house_grid"
    assert suggested(result) == {}
    result = await send(hass, result, {"grid_power_entity": "sensor.meter"})
    assert result["step_id"] == "battery"
    result = await send(hass, result, {"battery_charging_entity": "sensor.in"})
    assert result["errors"] == {"battery_discharging_entity": "other_way_missing"}
    battery = {
        "battery_power_entity": "sensor.battery",
        "battery_percent_entity": "sensor.soc",
        "battery_capacity": 9.5,
        "battery_reserve": 10,
    }
    result = await send(hass, result, battery)
    # The form shows what the sensors say, and asks for the direction of both.
    assert result["step_id"] == "check"
    readings = result["description_placeholders"]["readings"]
    assert "- Meter: **-1250 W**" in readings
    assert "- sensor.soc: **–**" in readings
    assert set(result["data_schema"].schema) == {"grid_positive", "battery_positive"}
    result = await send(
        hass, result, {"grid_positive": "buys", "battery_positive": "charges"}
    )
    assert result["step_id"] == "prices"
    prices = {
        "buy_price": 0.25,
        "sell_price_entity": "sensor.tariff",
        "plant_cost": 20000,
        "plant_since": "2025-05-01",
    }
    result = await send(hass, result, prices)
    assert result["type"] is FlowResultType.CREATE_ENTRY
    await hass.async_block_till_done()
    everything = {
        "grid_power_entity": "sensor.meter",
        "grid_positive": "buys",
        **battery,
        "battery_positive": "charges",
        **prices,
    }
    assert sunny_plant.options[CONF_ENERGY] == everything
    assert CHANGE_ENERGY not in sunny_plant.options
    sensors = sunny_plant.runtime_data.energy.sensors
    assert sensors.grid.one == "sensor.meter"
    assert sensors.battery.reverse

    # Somebody who changes something else leaves it as it is.
    result = await hass.config_entries.options.async_init(sunny_plant.entry_id)
    result = await send(hass, result, {CONF_SIDEBAR: True})
    assert result["type"] is FlowResultType.CREATE_ENTRY
    await hass.async_block_till_done()
    assert sunny_plant.options[CONF_ENERGY] == everything

    # Changed: the forms open with what is set.
    result = await start(hass, sunny_plant)
    assert suggested(result) == {"grid_power_entity": "sensor.meter"}
    result = await send(
        hass,
        result,
        {"grid_import_entity": "sensor.buys", "grid_export_entity": "sensor.sells"},
    )
    assert suggested(result) == battery
    result = await send(hass, result, {})
    # Nothing to ask about a direction, but still something to look at.
    assert result["step_id"] == "check"
    assert not result["data_schema"].schema
    result = await send(hass, result, {})
    assert suggested(result) == prices
    result = await send(hass, result, {})
    await hass.async_block_till_done()
    assert sunny_plant.options[CONF_ENERGY] == {
        "grid_import_entity": "sensor.buys",
        "grid_export_entity": "sensor.sells",
    }

    # Taken out: nothing filled in, nothing stored.
    result = await start(hass, sunny_plant)
    for step in ("battery", "prices"):
        result = await send(hass, result, {})
        assert result["step_id"] == step
    result = await send(hass, result, {})
    assert result["type"] is FlowResultType.CREATE_ENTRY
    await hass.async_block_till_done()
    assert CONF_ENERGY not in sunny_plant.options


@pytest.mark.parametrize(
    ("step", "values", "errors"),
    [
        (
            0,
            {"grid_power_entity": "sensor.a", "grid_import_entity": "sensor.b"},
            {"grid_power_entity": "one_or_two"},
        ),
        (
            0,
            {"grid_export_entity": "sensor.b"},
            {"grid_import_entity": "other_way_missing"},
        ),
        (
            1,
            {"battery_capacity": 5, "battery_capacity_entity": "sensor.b"},
            {"battery_capacity": "number_or_sensor"},
        ),
        (
            1,
            {"battery_reserve": 0, "battery_reserve_entity": "number.b"},
            {"battery_reserve": "number_or_sensor"},
        ),
        (
            2,
            {"sell_price": 0, "sell_price_entity": "input_number.b"},
            {"sell_price": "number_or_sensor"},
        ),
        (2, {"plant_since": "2026-06-22"}, {"plant_since": "not_yet"}),
    ],
)
async def test_what_does_not_fit_is_said(
    hass: HomeAssistant,
    sunny_plant: MockConfigEntry,
    step: int,
    values: dict,
    errors: dict,
) -> None:
    result = await start(hass, sunny_plant)
    for _ in range(step):
        result = await send(hass, result, {})
    asked = result["step_id"]
    result = await send(hass, result, values)
    assert result["errors"] == errors
    assert result["step_id"] == asked
    # What was typed is not lost.
    shown = suggested(result)
    shown.pop("battery_mode", None)
    assert shown == values


async def test_the_weather_entity_is_asked_last(
    hass: HomeAssistant, sunny_plant: MockConfigEntry
) -> None:
    result = await start(hass, sunny_plant, **{CONF_FORECAST_SOURCE: SOURCE_METEOSWISS})
    for values in ({"house_power_entity": "sensor.house"}, {}, {}, {}):
        result = await send(hass, result, values)
    assert result["step_id"] == "meteoswiss"
    with patch(
        "custom_components.bright_side.sources.meteoswiss.async_fetch",
        AsyncMock(return_value=[]),
    ):
        result = await send(hass, result, {"weather_entity": "weather.somewhere"})
        await hass.async_block_till_done(wait_background_tasks=True)
    assert sunny_plant.options[CONF_ENERGY] == {"house_power_entity": "sensor.house"}
    assert sunny_plant.options["weather_entity"] == "weather.somewhere"


# --- The Energy dashboard -----------------------------------------------------

OLD_GRID = {
    "type": "grid",
    "flow_from": [
        {
            "stat_energy_from": "sensor.kwh",
            "entity_energy_price": None,
            "number_energy_price": 0.25,
        }
    ],
    "flow_to": [
        {
            "stat_energy_to": "sensor.kwh2",
            "entity_energy_price": "sensor.tariff",
            "number_energy_price": None,
        }
    ],
    "power": [
        {
            "stat_rate": "sensor.helper",
            "power_config": {"stat_rate_inverted": "sensor.meter"},
        }
    ],
}
NEW_GRID = {
    "type": "grid",
    "stat_energy_from": "sensor.kwh",
    "entity_energy_price": "sensor.tariff",
    "number_energy_price": None,
    "entity_energy_price_export": None,
    "number_energy_price_export": 0.0,
    "stat_rate": "sensor.meter",
}
TWO_SENSORS = {
    "type": "battery",
    "stat_rate": "sensor.helper",
    "power_config": {"stat_rate_from": "sensor.out", "stat_rate_to": "sensor.in"},
}


@pytest.mark.parametrize(
    ("sources", "expected"),
    [
        ([], {}),
        (
            [OLD_GRID],
            {
                "grid_power_entity": "sensor.meter",
                "grid_positive": "sells",
                "buy_price": 0.25,
                "sell_price_entity": "sensor.tariff",
            },
        ),
        (
            [NEW_GRID],
            {
                "grid_power_entity": "sensor.meter",
                "grid_positive": "buys",
                "buy_price_entity": "sensor.tariff",
                "sell_price": 0.0,
            },
        ),
        (
            [TWO_SENSORS, {"type": "solar", "stat_energy_from": "sensor.kwh"}],
            {
                "battery_discharging_entity": "sensor.out",
                "battery_charging_entity": "sensor.in",
            },
        ),
        (
            [{"type": "battery", "stat_rate": "sensor.meter"}],
            {"battery_power_entity": "sensor.meter", "battery_positive": "discharges"},
        ),
        # Which of two? And a statistic that is no sensor here.
        ([TWO_SENSORS, TWO_SENSORS], {}),
        (
            [{"type": "battery", "stat_rate": "other:statistic"}],
            {"battery_positive": "discharges"},
        ),
    ],
)
async def test_what_the_energy_dashboard_suggests(
    hass: HomeAssistant, sources: list, expected: dict
) -> None:
    for sensor in ("meter", "helper", "tariff", "in", "out"):
        hass.states.async_set(f"sensor.{sensor}", "1", W)
    manager = AsyncMock(data={"energy_sources": sources})
    with patch(MANAGER, return_value=manager) as asked:
        # Not set up: nobody is asked.
        assert await async_suggestions(hass) == {}
        asked.assert_not_called()
        hass.config.components.add("energy")
        assert await async_suggestions(hass) == expected
        manager.data = None
        assert await async_suggestions(hass) == {}


async def test_a_suggestion_is_shown_and_never_taken_silently(
    hass: HomeAssistant, sunny_plant: MockConfigEntry, freezer: FrozenDateTimeFactory
) -> None:
    hass.config.components.add("energy")
    hass.states.async_set("sensor.meter", "1", W)
    manager = AsyncMock(data={"energy_sources": [NEW_GRID]})
    with patch(MANAGER, return_value=manager):
        result = await start(hass, sunny_plant)
        assert suggested(result) == {"grid_power_entity": "sensor.meter"}
        # Left open: nothing is stored.
        assert CONF_ENERGY not in sunny_plant.options
        # Cleared and another one chosen: that is what counts.
        for values in ({"house_power_entity": "sensor.house"}, {}, {}, {}):
            result = await send(hass, result, values)
        await hass.async_block_till_done()
        assert sunny_plant.options[CONF_ENERGY] == {
            "house_power_entity": "sensor.house"
        }
        # Once something is set, nothing is suggested any more.
        result = await start(hass, sunny_plant)
        assert suggested(result) == {"house_power_entity": "sensor.house"}


async def test_the_direction_belongs_to_the_sensor(
    hass: HomeAssistant, sunny_plant: MockConfigEntry
) -> None:
    meter = {"grid_power_entity": "sensor.meter"}
    result = await start(hass, sunny_plant)
    for values in (meter, {}, {"grid_positive": "sells"}, {}):
        result = await send(hass, result, values)
    await hass.async_block_till_done()
    # The same sensor again: its answer is there.
    result = await start(hass, sunny_plant)
    for values in (meter, {}):
        result = await send(hass, result, values)
    assert suggested(result) == {"grid_positive": "sells"}
    # Another one may count the other way.
    result = await start(hass, sunny_plant)
    for values in ({"grid_power_entity": "sensor.other"}, {}):
        result = await send(hass, result, values)
    assert result["step_id"] == "check"
    assert suggested(result) == {}


async def test_the_charge_known_already_is_suggested(
    hass: HomeAssistant, sunny_plant: MockConfigEntry
) -> None:
    inverter = {
        "battery_soc_entity": "sensor.soc",
        "pv_input_entity": "sensor.pv",
        "inverter_output_entity": "sensor.ac",
    }
    result = await start(hass, sunny_plant, **inverter)
    result = await send(hass, result, {})
    assert suggested(result) == {"battery_percent_entity": "sensor.soc"}


async def test_the_mode_of_the_battery(
    hass: HomeAssistant, sunny_plant: MockConfigEntry
) -> None:
    """Suggest is stored, show is the default and is not."""
    for mode, stored in (("suggest", "suggest"), ("show", None)):
        result = await start(hass, sunny_plant)
        result = await send(hass, result, {})
        assert result["step_id"] == "battery"
        result = await send(
            hass, result, {"battery_percent_entity": "sensor.soc", "battery_mode": mode}
        )
        assert result["step_id"] == "check"
        result = await send(hass, result, {})
        result = await send(hass, result, {})
        assert result["type"] is FlowResultType.CREATE_ENTRY
        await hass.async_block_till_done()
        assert sunny_plant.options[CONF_ENERGY].get("battery_mode") == stored
        assert sunny_plant.runtime_data.energy.suggests is (mode == "suggest")
