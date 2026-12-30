"""What a user sees: light, facades, demand, panels, and how they hold."""

from __future__ import annotations

from datetime import timedelta

import pytest
from freezegun.api import FrozenDateTimeFactory
from homeassistant.core import HomeAssistant
from homeassistant.helpers import device_registry as dr
from homeassistant.helpers import entity_registry as er
from pytest_homeassistant_custom_component.common import (
    MockConfigEntry,
    async_fire_time_changed,
)

from custom_components.bright_side.engine.calibration import MIN_HOURS
from custom_components.bright_side.sensor import panel_labels

from .conftest import PANELS, shine
from .synthetic import MORNING, NOON


def value(hass: HomeAssistant, entity_id: str) -> float:
    state = hass.states.get(entity_id)
    assert state is not None, entity_id
    return float(state.state)


async def tick(hass: HomeAssistant, freezer: FrozenDateTimeFactory, when) -> None:
    """Move the clock and let the regular update run."""
    freezer.move_to(when)
    async_fire_time_changed(hass, when)
    await hass.async_block_till_done(wait_background_tasks=True)


async def test_light(hass: HomeAssistant, sunny_plant: MockConfigEntry) -> None:
    prefix = "sensor.bright_side_"
    assert value(hass, prefix + "direct_normal_irradiance") == pytest.approx(700, abs=1)
    assert value(hass, prefix + "diffuse_horizontal_irradiance") == pytest.approx(
        90, abs=1
    )
    assert value(hass, prefix + "clear_sky_index") > 70
    assert value(hass, prefix + "model_error") < 1
    assert hass.states.get("binary_sensor.bright_side_sunshine").state == "on"
    valid = hass.states.get("binary_sensor.bright_side_irradiance_valid")
    assert valid.state == "on"
    assert valid.attributes["reason"] == "ok"


async def test_facades(hass: HomeAssistant, sunny_plant: MockConfigEntry) -> None:
    assert value(hass, "sensor.south_windows_direct_sun") > 300
    assert value(hass, "sensor.north_windows_direct_sun") == 0
    assert hass.states.get("binary_sensor.south_windows_shade").state == "on"
    assert hass.states.get("binary_sensor.north_windows_shade").state == "off"


async def test_every_plane_is_a_device_below_the_plant(
    hass: HomeAssistant, sunny_plant: MockConfigEntry
) -> None:
    devices = {
        next(iter(device.identifiers))[1]: device
        for device in dr.async_entries_for_config_entry(
            dr.async_get(hass), sunny_plant.entry_id
        )
    }
    plant = devices.pop(sunny_plant.entry_id)
    assert set(devices) == set(sunny_plant.subentries)
    for subentry_id, device in devices.items():
        assert device.name == sunny_plant.subentries[subentry_id].title
        assert device.via_device_id == plant.id
    entities = er.async_entries_for_config_entry(
        er.async_get(hass), sunny_plant.entry_id
    )
    assert len({e.unique_id for e in entities}) == len(entities)


async def test_panels(hass: HomeAssistant, sunny_plant: MockConfigEntry) -> None:
    shading = hass.states.get("sensor.roof_panel_1_shading")
    assert float(shading.state) == 0
    assert shading.attributes["learned"] is False
    assert value(hass, "sensor.roof_panel_1_performance") == pytest.approx(100, abs=1)
    assert value(hass, "sensor.roof_performance") == pytest.approx(100, abs=1)
    assert value(hass, "sensor.back_roof_expected_power") == pytest.approx(
        value(hass, "sensor.back_power"), rel=0.01
    )


async def test_surface_without_panels_is_one_panel(
    hass: HomeAssistant, sunny_plant: MockConfigEntry
) -> None:
    shading = hass.states.get("sensor.back_roof_shading")
    assert float(shading.state) == 0
    assert shading.attributes["learned"] is False
    assert hass.states.get("sensor.roof_shading") is None
    unique_ids = {
        e.unique_id
        for e in er.async_entries_for_config_entry(
            er.async_get(hass), sunny_plant.entry_id
        )
        if e.unique_id.startswith("back_")
    }
    assert unique_ids == {
        "back_surface_irradiance",
        "back_expected_power",
        "back_performance",
        "back_suggested_efficiency",
        "back_shading",
    }


async def test_shaded_panel_shows_up(
    hass: HomeAssistant, sunny_plant: MockConfigEntry, freezer: FrozenDateTimeFactory
) -> None:
    """Below expectation at first, learned as shade after a second day."""
    for day in range(1, 4):
        noon = NOON + timedelta(days=day)
        freezer.move_to(noon)
        shine(hass, noon, 700, 90, {PANELS[1]: 0.3})
        await tick(hass, freezer, noon)
        if day == 1:
            assert value(hass, "sensor.roof_panel_2_performance") < 60
    shading = hass.states.get("sensor.roof_panel_2_shading")
    assert shading.attributes["learned"] is True
    assert float(shading.state) == pytest.approx(70, abs=5)
    assert value(hass, "sensor.roof_panel_1_shading") == pytest.approx(0, abs=3)
    # The light did not suffer.
    assert value(hass, "sensor.bright_side_direct_normal_irradiance") == pytest.approx(
        700, abs=2
    )


async def test_weak_panel_sensor_names_the_panel(
    hass: HomeAssistant, sunny_plant: MockConfigEntry
) -> None:
    # Only a surface with several panels can tell a weak one from the rest.
    assert hass.states.get("binary_sensor.roof_weak_panel").state == "off"
    assert hass.states.get("binary_sensor.back_roof_weak_panel") is None
    assert hass.states.get("binary_sensor.wall_weak_panel") is None

    coordinator = sunny_plant.runtime_data.coordinator
    coordinator.plant.monitor.restore(
        {"streak": {PANELS[2]: 3}, "loss": {PANELS[2]: 0.8}}
    )
    await coordinator.async_refresh()
    weak = hass.states.get("binary_sensor.roof_weak_panel")
    assert weak.state == "on"
    assert weak.attributes["panels"] == [PANELS[2]]
    assert weak.attributes["loss"] == {PANELS[2]: 80}


async def test_suggested_efficiency_is_unknown_until_there_are_enough_hours(
    hass: HomeAssistant, sunny_plant: MockConfigEntry
) -> None:
    entity_id = "sensor.back_roof_suggested_efficiency"
    assert hass.states.get(entity_id).state == "unknown"
    assert hass.states.get(entity_id).attributes["clear_hours"] == 0
    entry = er.async_get(hass).async_get(entity_id)
    assert entry.entity_category is er.EntityCategory.DIAGNOSTIC

    coordinator = sunny_plant.runtime_data.coordinator
    coordinator.plant.calibration.restore(
        {"hours": {"back": [0.86, 0.87, 0.88] * (MIN_HOURS // 3 + 1)}}
    )
    await coordinator.async_refresh()
    state = hass.states.get(entity_id)
    assert float(state.state) == pytest.approx(87)
    assert state.attributes["clear_hours"] == 3 * (MIN_HOURS // 3 + 1)
    # A suggestion only: the surface keeps what the user set.
    assert sunny_plant.subentries["back"].data["efficiency"] == 90
    assert hass.states.get("sensor.wall_suggested_efficiency").state == "unknown"


async def test_new_reading_is_used_without_waiting_for_the_clock(
    hass: HomeAssistant, sunny_plant: MockConfigEntry, freezer: FrozenDateTimeFactory
) -> None:
    shine(hass, NOON, 0, 150)
    await hass.async_block_till_done()
    await tick(hass, freezer, NOON + timedelta(seconds=10))
    assert value(hass, "sensor.south_windows_direct_sun") < 1
    assert hass.states.get("binary_sensor.south_windows_shade").state == "off"


async def test_demand_holds_while_data_is_missing(
    hass: HomeAssistant, sunny_plant: MockConfigEntry, freezer: FrozenDateTimeFactory
) -> None:
    for entity in (*PANELS, "sensor.back_power", "sensor.wall_power"):
        hass.states.async_set(entity, "unavailable")
    await tick(hass, freezer, NOON + timedelta(minutes=3))
    valid = hass.states.get("binary_sensor.bright_side_irradiance_valid")
    assert valid.state == "off"
    assert valid.attributes["reason"] == "no_data"
    assert hass.states.get("binary_sensor.south_windows_shade").state == "on"
    assert hass.states.get("sensor.south_windows_direct_sun").state == "unknown"
    assert hass.states.get("binary_sensor.bright_side_sunshine").state == "unknown"
    # Diagnosis values keep the last comparison instead.
    assert value(hass, "sensor.roof_performance") == pytest.approx(100, abs=1)


async def test_threshold_applies_at_once_and_survives_a_reload(
    hass: HomeAssistant, sunny_plant: MockConfigEntry
) -> None:
    summer = "number.bright_side_shading_threshold_summer"
    assert value(hass, summer) == 200
    await hass.services.async_call(
        "number", "set_value", {"entity_id": summer, "value": 600}, blocking=True
    )
    assert value(hass, "sensor.bright_side_shading_threshold") == 600
    assert hass.states.get("binary_sensor.south_windows_shade").state == "off"

    await hass.config_entries.async_reload(sunny_plant.entry_id)
    await hass.async_block_till_done()
    assert value(hass, summer) == 600


async def test_sunshine_is_counted_and_starts_over_at_midnight(
    hass: HomeAssistant,
    config_entry: MockConfigEntry,
    freezer: FrozenDateTimeFactory,
) -> None:
    await hass.config.async_set_time_zone("UTC")
    freezer.move_to(MORNING)
    shine(hass, MORNING, 700, 90)
    assert await hass.config_entries.async_setup(config_entry.entry_id)
    await hass.async_block_till_done()
    for minute in range(5, 65, 5):
        when = MORNING + timedelta(minutes=minute)
        freezer.move_to(when)
        shine(hass, when, 700, 90)
        await tick(hass, freezer, when)
    assert value(hass, "sensor.bright_side_sunshine_today") == pytest.approx(
        1, abs=0.01
    )
    await hass.config_entries.async_reload(config_entry.entry_id)
    await hass.async_block_till_done()
    assert value(hass, "sensor.bright_side_sunshine_today") == pytest.approx(
        1, abs=0.01
    )
    await tick(hass, freezer, MORNING + timedelta(hours=20))
    assert value(hass, "sensor.bright_side_sunshine_today") == 0


async def test_curtailment(
    hass: HomeAssistant, config_entry: MockConfigEntry, freezer: FrozenDateTimeFactory
) -> None:
    hass.config_entries.async_update_entry(
        config_entry,
        options={
            "battery_soc_entity": "sensor.soc",
            "pv_input_entity": "sensor.pv",
            "inverter_output_entity": "sensor.out",
        },
    )
    hass.states.async_set("sensor.soc", "100", {"unit_of_measurement": "%"})
    hass.states.async_set("sensor.pv", "0.6", {"unit_of_measurement": "kW"})
    hass.states.async_set("sensor.out", "590", {"unit_of_measurement": "W"})
    freezer.move_to(NOON)
    shine(hass, NOON, 300, 90)
    assert await hass.config_entries.async_setup(config_entry.entry_id)
    await hass.async_block_till_done()
    assert hass.states.get("binary_sensor.bright_side_curtailment").state == "on"
    valid = hass.states.get("binary_sensor.bright_side_irradiance_valid")
    assert valid.attributes["reason"] == "curtailed"

    hass.states.async_set("sensor.soc", "80", {"unit_of_measurement": "%"})
    await tick(hass, freezer, NOON + timedelta(minutes=3))
    assert hass.states.get("binary_sensor.bright_side_curtailment").state == "off"


@pytest.mark.parametrize(
    ("state", "threshold"), [("Summer", 200), ("Heating", 350), ("unavailable", 350)]
)
async def test_season_entity(
    hass: HomeAssistant, config_entry: MockConfigEntry, state: str, threshold: int
) -> None:
    hass.states.async_set("input_select.season", state)
    hass.config_entries.async_update_entry(
        config_entry,
        options={"season_entity": "input_select.season", "summer_states": ["Summer"]},
    )
    assert await hass.config_entries.async_setup(config_entry.entry_id)
    await hass.async_block_till_done()
    assert value(hass, "sensor.bright_side_shading_threshold") == threshold


def test_panel_labels() -> None:
    assert panel_labels(PANELS) == {p: str(n) for n, p in enumerate(PANELS, 1)}
    grid = ["sensor.a_panel_1_1_power", "sensor.a_panel_2_1_power"]
    assert list(panel_labels(grid).values()) == ["1", "2"]
    both = [*grid, "sensor.a_panel_2_2_power"]
    assert list(panel_labels(both).values()) == ["1 1", "2 1", "2 2"]
    assert panel_labels(["sensor.x"]) == {"sensor.x": "1"}
    assert list(panel_labels(["sensor.p", "sensor.p_2"]).values()) == ["1", "2"]
