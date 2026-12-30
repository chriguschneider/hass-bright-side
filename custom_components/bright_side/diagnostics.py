"""Diagnostics download for Bright Side.

Users attach this file to bug reports, and bug reports are public: every
secret and everything that locates the user is redacted. Add new keys to
``TO_REDACT`` in the same PR that stores them.
"""

from __future__ import annotations

from dataclasses import asdict
from typing import Any

from homeassistant.components.diagnostics import async_redact_data
from homeassistant.const import (
    CONF_API_KEY,
    CONF_HOST,
    CONF_LATITUDE,
    CONF_LONGITUDE,
    CONF_PASSWORD,
    CONF_TOKEN,
    CONF_USERNAME,
)
from homeassistant.core import HomeAssistant
from homeassistant.util import dt as dt_util

from .const import CONF_HORIZON, CONF_STATION, CONF_WEATHER_ENTITY, VERSION
from .coordinator import IntegrationConfigEntry, IntegrationCoordinator

TO_REDACT = {
    CONF_API_KEY,
    CONF_HOST,
    CONF_LATITUDE,
    CONF_LONGITUDE,
    CONF_PASSWORD,
    CONF_TOKEN,
    CONF_USERNAME,
    # Sun position plus time of day gives away where the plant stands, and the
    # clear-sky values follow directly from the sun position.
    "sun",
    "clear_sky_dni",
    "clear_sky_index",
    "direct_horizontal",
    # Sunrise and sunset of the power curve locate the plant just as well.
    "today_curve",
    "tomorrow_curve",
    # The skyline around the house.
    CONF_HORIZON,
    "serial",
    "serial_number",
    "unique_id",
    # The request URL carries the location (ADR-0006).
    "url",
    # Often named after the place of the forecast (ADR-0007).
    CONF_WEATHER_ENTITY,
    # Usually named after the place of the station (ADR-0010).
    CONF_STATION,
}


async def async_get_config_entry_diagnostics(
    hass: HomeAssistant, entry: IntegrationConfigEntry
) -> dict[str, Any]:
    """Return diagnostics for a config entry."""
    coordinator = entry.runtime_data.coordinator
    # async_redact_data only walks dicts and lists; a dataclass would slip
    # through unredacted.
    data = asdict(coordinator.data) if coordinator.data else None
    return async_redact_data(
        {
            "version": VERSION,
            "entry": {
                "title": entry.title,
                "unique_id": entry.unique_id,
                "data": dict(entry.data),
                "options": dict(entry.options),
                "subentries": [
                    {"type": s.subentry_type, "title": s.title, "data": dict(s.data)}
                    for s in entry.subentries.values()
                ],
            },
            "learned_sun_positions": {
                panel: shading.known_bins
                for panel, shading in coordinator.plant.shading.items()
            },
            "coordinator": {
                "last_update_success": coordinator.last_update_success,
                "last_exception": (
                    repr(coordinator.last_exception)
                    if coordinator.last_exception
                    else None
                ),
                "update_interval": str(coordinator.update_interval),
                "data": data,
            },
            "forecast": _forecast(coordinator),
        },
        TO_REDACT,
    )


def _forecast(coordinator: IntegrationCoordinator) -> dict[str, Any] | None:
    """State of the weather source: when, how much, and the last error."""
    if (forecast := coordinator.forecast) is None:
        return None
    intervals = forecast.intervals(dt_util.utcnow())
    return {
        "source": forecast.source,
        "updated": forecast.updated,
        "intervals": len(intervals),
        "first_start": intervals[0].start if intervals else None,
        "last_end": intervals[-1].end if intervals else None,
        "failures": forecast.failures,
        "last_error": forecast.last_error,
        "next_refresh": forecast.next_refresh,
    }
