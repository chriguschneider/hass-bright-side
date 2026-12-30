"""The Bright Side integration."""

from __future__ import annotations

from homeassistant.const import Platform
from homeassistant.core import HomeAssistant

from .coordinator import (
    IntegrationConfigEntry,
    IntegrationCoordinator,
    IntegrationData,
    storage,
)
from .entity import create_devices

PLATFORMS: list[Platform] = [
    Platform.BINARY_SENSOR,
    Platform.NUMBER,
    Platform.SENSOR,
]


async def async_setup_entry(hass: HomeAssistant, entry: IntegrationConfigEntry) -> bool:
    """Set up Bright Side from a config entry."""
    coordinator = IntegrationCoordinator(hass, entry)
    await coordinator.async_config_entry_first_refresh()
    entry.runtime_data = IntegrationData(coordinator=coordinator)

    create_devices(hass, entry)
    # Changed options and added, changed or removed surfaces all end up here.
    entry.async_on_unload(entry.add_update_listener(_async_update_listener))
    await hass.config_entries.async_forward_entry_setups(entry, PLATFORMS)
    return True


async def async_unload_entry(
    hass: HomeAssistant, entry: IntegrationConfigEntry
) -> bool:
    """Unload a config entry."""
    unloaded = await hass.config_entries.async_unload_platforms(entry, PLATFORMS)
    if unloaded:
        await entry.runtime_data.coordinator.async_save()
    return unloaded


async def async_remove_entry(
    hass: HomeAssistant, entry: IntegrationConfigEntry
) -> None:
    """Delete what was learned together with the entry."""
    await storage(hass, entry.entry_id).async_remove()


async def _async_update_listener(
    hass: HomeAssistant, entry: IntegrationConfigEntry
) -> None:
    """Reload the entry so changed options take effect."""
    await hass.config_entries.async_reload(entry.entry_id)
