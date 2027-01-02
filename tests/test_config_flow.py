"""Setting up the plant, its surfaces and facades through the UI."""

from __future__ import annotations

from homeassistant import config_entries
from homeassistant.core import HomeAssistant
from homeassistant.data_entry_flow import FlowResultType
from pytest_homeassistant_custom_component.common import MockConfigEntry

from custom_components.bright_side.const import DOMAIN

SURFACE = {
    "name": "Garage",
    "azimuth": 90,
    "tilt": 10,
    "peak_power": 2000,
    "efficiency": 90,
    "used_for_light": True,
}


async def _start(hass: HomeAssistant):
    return await hass.config_entries.flow.async_init(
        DOMAIN, context={"source": config_entries.SOURCE_USER}
    )


async def test_user_flow_creates_entry(hass: HomeAssistant) -> None:
    result = await _start(hass)
    assert result["type"] is FlowResultType.FORM
    assert result["step_id"] == "user"

    result = await hass.config_entries.flow.async_configure(result["flow_id"], {})
    assert result["type"] is FlowResultType.CREATE_ENTRY
    assert result["title"] == "Bright Side"


async def test_half_filled_groups_are_refused(hass: HomeAssistant) -> None:
    result = await _start(hass)
    result = await hass.config_entries.flow.async_configure(
        result["flow_id"], {"battery_soc_entity": "sensor.soc"}
    )
    assert result["errors"] == {"base": "curtailment_incomplete"}
    result = await hass.config_entries.flow.async_configure(
        result["flow_id"], {"season_entity": "input_select.season"}
    )
    assert result["errors"] == {"summer_states": "summer_states_missing"}
    result = await hass.config_entries.flow.async_configure(result["flow_id"], {})
    assert result["type"] is FlowResultType.CREATE_ENTRY


async def test_a_light_sensor_is_refused_as_station(hass: HomeAssistant) -> None:
    hass.states.async_set("sensor.terrace", "8000", {"unit_of_measurement": "lx"})
    result = await _start(hass)
    result = await hass.config_entries.flow.async_configure(
        result["flow_id"], {"station_entity": "sensor.terrace"}
    )
    assert result["errors"] == {"station_entity": "station_unit"}


async def test_second_entry_is_refused(hass: HomeAssistant) -> None:
    first = await _start(hass)
    await hass.config_entries.flow.async_configure(first["flow_id"], {})

    second = await _start(hass)
    assert second["type"] is FlowResultType.ABORT
    assert second["reason"] == "single_instance_allowed"


async def _add(hass: HomeAssistant, entry: MockConfigEntry, kind: str):
    return await hass.config_entries.subentries.async_init(
        (entry.entry_id, kind), context={"source": config_entries.SOURCE_USER}
    )


async def test_add_surface(hass: HomeAssistant, sunny_plant: MockConfigEntry) -> None:
    configure = hass.config_entries.subentries.async_configure
    result = await _add(hass, sunny_plant, "surface")
    assert result["type"] is FlowResultType.FORM

    result = await configure(result["flow_id"], SURFACE)
    assert result["errors"] == {"base": "no_power"}

    # 5 for 5 kWp: the form asks for watts.
    result = await configure(
        result["flow_id"],
        {**SURFACE, "peak_power": 5, "power_entity": "sensor.garage_power"},
    )
    assert result["errors"] == {"peak_power": "peak_power_too_small"}

    panels = ["sensor.garage_1", "sensor.garage_2"]
    result = await configure(
        result["flow_id"],
        {**SURFACE, "panel_entities": panels, "horizon": "0 5\nhouse 20"},
    )
    assert result["errors"] == {"horizon": "horizon_invalid"}
    assert result["description_placeholders"]["detail"] == "line 2: house 20"

    result = await configure(
        result["flow_id"], {**SURFACE, "panel_entities": panels, "horizon": "0 5"}
    )
    assert result["type"] is FlowResultType.CREATE_ENTRY
    await hass.async_block_till_done()
    # The entry reloaded: the new surface is there with both panels.
    assert hass.states.get("sensor.garage_performance") is not None
    assert hass.states.get("sensor.garage_panel_2_shading") is not None


async def test_add_facade(hass: HomeAssistant, sunny_plant: MockConfigEntry) -> None:
    result = await _add(hass, sunny_plant, "facade")
    result = await hass.config_entries.subentries.async_configure(
        result["flow_id"], {"name": "Roof window", "azimuth": 180, "tilt": 35}
    )
    assert result["type"] is FlowResultType.CREATE_ENTRY
    await hass.async_block_till_done()
    assert float(hass.states.get("sensor.roof_window_direct_sun").state) > 500


async def test_change_surface(
    hass: HomeAssistant, sunny_plant: MockConfigEntry
) -> None:
    result = await sunny_plant.start_subentry_reconfigure_flow(hass, "back")
    assert result["type"] is FlowResultType.FORM
    assert result["step_id"] == "reconfigure"
    result = await hass.config_entries.subentries.async_configure(
        result["flow_id"],
        {
            **SURFACE,
            "name": "North roof",
            "azimuth": 10,
            "power_entity": "sensor.back_power",
        },
    )
    assert result["type"] is FlowResultType.ABORT
    assert result["reason"] == "reconfigure_successful"
    await hass.async_block_till_done()
    changed = sunny_plant.subentries["back"]
    assert changed.title == "North roof"
    assert changed.data["azimuth"] == 10
    assert "name" not in changed.data


async def test_a_new_plant_has_the_page_unless_somebody_says_no(
    hass: HomeAssistant,
) -> None:
    result = await _start(hass)
    result = await hass.config_entries.flow.async_configure(result["flow_id"], {})
    assert result["options"]["show_in_sidebar"] is True


async def test_a_new_plant_without_the_page(hass: HomeAssistant) -> None:
    result = await _start(hass)
    result = await hass.config_entries.flow.async_configure(
        result["flow_id"], {"show_in_sidebar": False}
    )
    assert result["options"]["show_in_sidebar"] is False
