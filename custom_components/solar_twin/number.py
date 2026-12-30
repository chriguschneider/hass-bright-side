"""Numbers: the two shading thresholds, adjustable from a dashboard."""

from __future__ import annotations

from homeassistant.components.number import (
    NumberDeviceClass,
    NumberEntity,
    NumberEntityDescription,
    NumberMode,
)
from homeassistant.const import EntityCategory, UnitOfIrradiance
from homeassistant.core import HomeAssistant
from homeassistant.helpers.entity_platform import AddConfigEntryEntitiesCallback

from .coordinator import (
    THRESHOLD_SUMMER,
    THRESHOLD_WINTER,
    IntegrationConfigEntry,
)
from .entity import TwinEntity

PARALLEL_UPDATES = 0


async def async_setup_entry(
    hass: HomeAssistant,
    entry: IntegrationConfigEntry,
    async_add_entities: AddConfigEntryEntitiesCallback,
) -> None:
    """Set up the thresholds."""
    coordinator = entry.runtime_data.coordinator
    async_add_entities(
        ThresholdNumber(coordinator, season)
        for season in (THRESHOLD_SUMMER, THRESHOLD_WINTER)
    )


class ThresholdNumber(TwinEntity, NumberEntity):
    """Direct sunlight on a facade from which it should be shaded."""

    def __init__(self, coordinator, season: str) -> None:
        super().__init__(
            coordinator,
            NumberEntityDescription(
                key=f"shading_threshold_{season}",
                translation_key=f"shading_threshold_{season}",
                device_class=NumberDeviceClass.IRRADIANCE,
                native_unit_of_measurement=UnitOfIrradiance.WATTS_PER_SQUARE_METER,
                native_min_value=50,
                native_max_value=800,
                native_step=10,
                mode=NumberMode.SLIDER,
                entity_category=EntityCategory.CONFIG,
            ),
        )
        self._season = season

    @property
    def native_value(self) -> float:
        """Return the threshold."""
        return self.coordinator.thresholds[self._season]

    async def async_set_native_value(self, value: float) -> None:
        """Change the threshold; the demand follows at once."""
        await self.coordinator.async_set_threshold(self._season, value)
