"""The forecast of the plant for the Energy dashboard.

Home Assistant asks every integration with this module for
``{"wh_hours": {start of the hour (ISO 8601): Wh}}``
(``homeassistant/components/energy/types.py``, ``SolarForecastType``).
"""

from __future__ import annotations

from homeassistant.config_entries import ConfigEntryState
from homeassistant.core import HomeAssistant

from .const import DOMAIN


async def async_get_solar_forecast(
    hass: HomeAssistant, config_entry_id: str
) -> dict[str, dict[str, float | int]] | None:
    """Expected energy per hour; None without a forecast."""
    entry = hass.config_entries.async_get_entry(config_entry_id)
    if (
        entry is None
        or entry.domain != DOMAIN
        or entry.state is not ConfigEntryState.LOADED
    ):
        return None
    hours = entry.runtime_data.coordinator.forecast_hours()
    if hours is None:
        return None
    return {
        "wh_hours": {
            start.isoformat(): round(wh, 1) for start, wh in hours.items()
        }
    }
