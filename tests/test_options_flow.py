"""Options: open, submit, stored, and the entry reloads to apply them."""

from __future__ import annotations

from datetime import timedelta
from unittest.mock import AsyncMock, patch

import pytest
from homeassistant.config_entries import ConfigEntryState
from homeassistant.core import HomeAssistant
from homeassistant.data_entry_flow import FlowResultType, InvalidData
from pytest_homeassistant_custom_component.common import MockConfigEntry

from custom_components.bright_side.const import (
    CONF_FORECAST_SOURCE,
    CONF_NO_HUMOUR,
    CONF_SIDEBAR,
    CONF_STATION_CADENCE,
    CONF_UPDATE_INTERVAL,
    SOURCE_NONE,
    SOURCE_OPEN_METEO,
    STATION_SEVERAL,
)

FETCH = "custom_components.bright_side.sources.open_meteo.async_fetch"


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

    # No weather source unless one is chosen (ADR-0006).
    assert sunny_plant.options == {
        CONF_UPDATE_INTERVAL: 5,
        CONF_FORECAST_SOURCE: SOURCE_NONE,
        CONF_STATION_CADENCE: STATION_SEVERAL,
        CONF_SIDEBAR: False,
        CONF_NO_HUMOUR: False,
    }
    # The update listener reloaded the entry: new runtime data, new interval.
    assert sunny_plant.state is ConfigEntryState.LOADED
    assert sunny_plant.runtime_data is not before
    assert sunny_plant.runtime_data.coordinator.update_interval == timedelta(minutes=5)
    assert sunny_plant.runtime_data.coordinator.forecast is None


async def test_options_choose_open_meteo(
    hass: HomeAssistant, sunny_plant: MockConfigEntry
) -> None:
    result = await hass.config_entries.options.async_init(sunny_plant.entry_id)
    with patch(FETCH, AsyncMock(return_value=[])) as fetch:
        result = await hass.config_entries.options.async_configure(
            result["flow_id"], {CONF_FORECAST_SOURCE: SOURCE_OPEN_METEO}
        )
        assert result["type"] is FlowResultType.CREATE_ENTRY
        await hass.async_block_till_done(wait_background_tasks=True)

    assert sunny_plant.options[CONF_FORECAST_SOURCE] == SOURCE_OPEN_METEO
    assert sunny_plant.runtime_data.coordinator.forecast.source == SOURCE_OPEN_METEO
    fetch.assert_awaited_once()


async def test_options_reject_unknown_source(
    hass: HomeAssistant, sunny_plant: MockConfigEntry
) -> None:
    result = await hass.config_entries.options.async_init(sunny_plant.entry_id)
    with pytest.raises(InvalidData):
        await hass.config_entries.options.async_configure(
            result["flow_id"], {CONF_FORECAST_SOURCE: "somewhere"}
        )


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
