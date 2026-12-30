"""Binary sensors: sunshine, trust in the light, shading demand."""

from __future__ import annotations

from collections.abc import Callable
from dataclasses import dataclass
from typing import Any

from homeassistant.components.binary_sensor import (
    BinarySensorEntity,
    BinarySensorEntityDescription,
)
from homeassistant.const import EntityCategory
from homeassistant.core import HomeAssistant
from homeassistant.helpers.entity_platform import AddConfigEntryEntitiesCallback

from .const import SUBENTRY_FACADE
from .coordinator import IntegrationConfigEntry, TwinData
from .entity import TwinEntity

PARALLEL_UPDATES = 0


@dataclass(frozen=True, kw_only=True)
class TwinBinaryDescription(BinarySensorEntityDescription):
    """A binary sensor of the plant."""

    value: Callable[[TwinData], bool | None]
    attributes: Callable[[TwinData], dict[str, Any]] | None = None


SUNSHINE = TwinBinaryDescription(
    key="sunshine",
    translation_key="sunshine",
    value=lambda d: d.sunshine if d.plant.valid else None,
)
VALID = TwinBinaryDescription(
    key="irradiance_valid",
    translation_key="irradiance_valid",
    entity_category=EntityCategory.DIAGNOSTIC,
    value=lambda d: d.plant.valid,
    attributes=lambda d: {"reason": d.plant.reason.value},
)
CURTAILED = TwinBinaryDescription(
    key="curtailment",
    translation_key="curtailment",
    entity_category=EntityCategory.DIAGNOSTIC,
    value=lambda d: d.curtailed,
)
SHADE = BinarySensorEntityDescription(key="shade", translation_key="shade")


async def async_setup_entry(
    hass: HomeAssistant,
    entry: IntegrationConfigEntry,
    async_add_entities: AddConfigEntryEntitiesCallback,
) -> None:
    """Set up the binary sensors."""
    coordinator = entry.runtime_data.coordinator
    plant = [SUNSHINE, VALID]
    if coordinator.watches_curtailment:
        plant.append(CURTAILED)
    async_add_entities(TwinBinarySensor(coordinator, d) for d in plant)
    for subentry in entry.subentries.values():
        if subentry.subentry_type == SUBENTRY_FACADE:
            async_add_entities(
                [ShadeSensor(coordinator, SHADE, subentry)],
                config_subentry_id=subentry.subentry_id,
            )


class TwinBinarySensor(TwinEntity, BinarySensorEntity):
    """A yes/no answer about the plant."""

    entity_description: TwinBinaryDescription

    @property
    def is_on(self) -> bool | None:
        """Return the answer, None while the light is not known."""
        return self.entity_description.value(self.coordinator.data)

    @property
    def extra_state_attributes(self) -> dict[str, Any] | None:
        """Return the details."""
        if self.entity_description.attributes is None:
            return None
        return self.entity_description.attributes(self.coordinator.data)


class ShadeSensor(TwinEntity, BinarySensorEntity):
    """On while the sun alone calls for shading this facade.

    Never unknown: without a trusted measurement it holds the last answer.
    Automations check ``irradiance_valid`` to tell the two apart.
    """

    def __init__(self, coordinator, description, subentry) -> None:
        super().__init__(coordinator, description, subentry)
        self._facade = subentry.subentry_id

    @property
    def is_on(self) -> bool:
        """Return the demand."""
        return self.coordinator.data.demand.get(self._facade, False)
