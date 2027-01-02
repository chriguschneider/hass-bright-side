"""Entry setup, unload and removal."""

from __future__ import annotations

from datetime import timedelta

from freezegun.api import FrozenDateTimeFactory
from homeassistant.config_entries import ConfigEntryState
from homeassistant.core import HomeAssistant
from pytest_homeassistant_custom_component.common import (
    MockConfigEntry,
    async_fire_time_changed,
)

from custom_components.bright_side.const import DOMAIN
from custom_components.bright_side.coordinator import IntegrationData

from .conftest import PANELS
from .synthetic import NOON


async def test_setup_unload_remove(
    hass: HomeAssistant, sunny_plant: MockConfigEntry, hass_storage
) -> None:
    assert sunny_plant.state is ConfigEntryState.LOADED
    assert isinstance(sunny_plant.runtime_data, IntegrationData)

    assert await hass.config_entries.async_unload(sunny_plant.entry_id)
    await hass.async_block_till_done()
    assert sunny_plant.state is ConfigEntryState.NOT_LOADED
    key = f"{DOMAIN}.{sunny_plant.entry_id}"
    assert key in hass_storage

    await hass.config_entries.async_remove(sunny_plant.entry_id)
    await hass.async_block_till_done()
    assert key not in hass_storage


async def test_learned_data_is_saved_while_running(
    hass: HomeAssistant,
    sunny_plant: MockConfigEntry,
    freezer: FrozenDateTimeFactory,
    hass_storage,
) -> None:
    """Regular updates must not push the write into the future forever."""
    key = f"{DOMAIN}.{sunny_plant.entry_id}"
    assert key not in hass_storage
    for minute in range(2, 22, 2):
        freezer.move_to(NOON + timedelta(minutes=minute))
        async_fire_time_changed(hass)
        await hass.async_block_till_done(wait_background_tasks=True)
    # Surfaces without panel readings learn as one panel under their own ID.
    assert "shading" not in hass_storage[key]["data"]
    shade = hass_storage[f"{key}.shading"]["data"]
    # Written at once on the first start, then once an hour.
    assert set(shade["shading"]) == {*PANELS, "back", "wall"}
    # The clear hours behind the suggested efficiency, per surface.
    assert set(hass_storage[key]["data"]["calibration"]["hours"]) == {
        "roof",
        "back",
        "wall",
    }


async def test_empty_plant_loads(hass: HomeAssistant) -> None:
    """Right after the setup there is no surface yet."""
    entry = MockConfigEntry(domain=DOMAIN, title="Bright Side", data={})
    entry.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()
    assert entry.state is ConfigEntryState.LOADED


async def test_sensors_that_come_up_later(
    hass: HomeAssistant, config_entry: MockConfigEntry
) -> None:
    """At startup the inverter integration may not be ready."""
    assert await hass.config_entries.async_setup(config_entry.entry_id)
    await hass.async_block_till_done()
    assert config_entry.state is ConfigEntryState.LOADED
