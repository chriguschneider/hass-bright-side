"""Shared base of all Bright Side entities."""

from __future__ import annotations

from typing import Any

from homeassistant.config_entries import ConfigSubentry
from homeassistant.core import HomeAssistant, callback
from homeassistant.helpers import device_registry as dr
from homeassistant.helpers.device_registry import DeviceEntryType, DeviceInfo
from homeassistant.helpers.entity import EntityDescription
from homeassistant.helpers.update_coordinator import CoordinatorEntity

from .const import DOMAIN, MANUFACTURER, SUBENTRY_FACADE
from .coordinator import IntegrationConfigEntry, IntegrationCoordinator


def _device_fields(
    entry: IntegrationConfigEntry, subentry: ConfigSubentry | None = None
) -> dict[str, Any]:
    """Describe the plant, or one surface or facade.

    A plain dict: unpacking a ``DeviceInfo`` is deprecated since Home Assistant
    2026.12, where it became a dataclass.
    """
    if subentry is None:
        return {
            "identifiers": {(DOMAIN, entry.entry_id)},
            "name": entry.title,
            "manufacturer": MANUFACTURER,
            "entry_type": DeviceEntryType.SERVICE,
        }
    facade = subentry.subentry_type == SUBENTRY_FACADE
    return {
        "identifiers": {(DOMAIN, subentry.subentry_id)},
        "name": subentry.title,
        "manufacturer": MANUFACTURER,
        "model": "Facade" if facade else "Surface",
        "entry_type": DeviceEntryType.SERVICE,
    }


@callback
def create_devices(hass: HomeAssistant, entry: IntegrationConfigEntry) -> None:
    """Create every device and hang the planes below the plant.

    Done here and not with ``via_device`` in the device info: that key is
    deprecated and its successor does not exist in the oldest supported
    Home Assistant. Updating the registry works in all of them.
    """
    registry = dr.async_get(hass)
    plant = registry.async_get_or_create(
        config_entry_id=entry.entry_id, **_device_fields(entry)
    )
    for subentry in entry.subentries.values():
        device = registry.async_get_or_create(
            config_entry_id=entry.entry_id,
            config_subentry_id=subentry.subentry_id,
            **_device_fields(entry, subentry),
        )
        registry.async_update_device(device.id, via_device_id=plant.id)


class TwinEntity(CoordinatorEntity[IntegrationCoordinator]):
    """An entity of the plant, or of one surface or facade."""

    _attr_has_entity_name = True

    def __init__(
        self,
        coordinator: IntegrationCoordinator,
        description: EntityDescription,
        subentry: ConfigSubentry | None = None,
    ) -> None:
        super().__init__(coordinator)
        self.entity_description = description
        entry = coordinator.config_entry
        owner = subentry.subentry_id if subentry else entry.entry_id
        self._attr_unique_id = f"{owner}_{description.key}"
        self._attr_device_info = DeviceInfo(**_device_fields(entry, subentry))

    @property
    def available(self) -> bool:
        """Follow the data, not the last poll."""
        return self.coordinator.data is not None
