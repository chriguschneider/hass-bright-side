"""Options: open, submit, stored, and the entry reloads to apply them."""

from __future__ import annotations

from datetime import timedelta

import pytest
from homeassistant.config_entries import ConfigEntryState
from homeassistant.core import HomeAssistant
from homeassistant.data_entry_flow import FlowResultType, InvalidData
from pytest_homeassistant_custom_component.common import MockConfigEntry

from custom_components.solar_twin.const import CONF_UPDATE_INTERVAL


async def test_options_update_and_reload(
    hass: HomeAssistant, sunny_plant: MockConfigEntry
) -> None:
    before = sunny_plant.runtime_data

    result = await hass.config_entries.options.async_init(sunny_plant.entry_id)
    assert result["type"] is FlowResultType.FORM
    assert result["step_id"] == "init"

    # Leaving the temperature out clears it.
    result = await hass.config_entries.options.async_configure(
        result["flow_id"], {CONF_UPDATE_INTERVAL: 5}
    )
    assert result["type"] is FlowResultType.CREATE_ENTRY
    await hass.async_block_till_done()

    assert sunny_plant.options == {CONF_UPDATE_INTERVAL: 5}
    # The update listener reloaded the entry: new runtime data, new interval.
    assert sunny_plant.state is ConfigEntryState.LOADED
    assert sunny_plant.runtime_data is not before
    assert sunny_plant.runtime_data.coordinator.update_interval == timedelta(minutes=5)


async def test_options_reject_out_of_range(
    hass: HomeAssistant, sunny_plant: MockConfigEntry
) -> None:
    before = dict(sunny_plant.options)
    result = await hass.config_entries.options.async_init(sunny_plant.entry_id)
    with pytest.raises(InvalidData):
        await hass.config_entries.options.async_configure(
            result["flow_id"], {CONF_UPDATE_INTERVAL: 0}
        )
    assert sunny_plant.options == before
