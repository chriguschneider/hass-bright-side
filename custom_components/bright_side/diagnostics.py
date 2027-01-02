"""Diagnostics download for Bright Side.

Users attach this file to bug reports, and bug reports are public, so the file
must not allow the plant to be located, not even by calculation: the sun
position follows from the light components (``asin((ghi - dhi) / dni)``), from
the light on surfaces of known orientation, and from the times of the first sun
and the peaks. ``coordinator.data`` is therefore built from an explicit list
(``_twin_data``); a new field of ``TwinData`` stays out of the file until it is
added there. No time stamps are exported, only ages. On top of that, secrets
and location keys in what is exported are redacted (``TO_REDACT``); add new
keys there in the same PR that stores them.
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

from .const import CONF_ENERGY, CONF_HORIZON, CONF_STATION, CONF_WEATHER_ENTITY, VERSION
from .coordinator import IntegrationConfigEntry, IntegrationCoordinator, TwinData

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
    data = _twin_data(coordinator.data) if coordinator.data else None
    return async_redact_data(
        {
            "version": VERSION,
            "entry": {
                "title": entry.title,
                "unique_id": entry.unique_id,
                "data": dict(entry.data),
                "options": _options(entry),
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
            # The energies of the days would give away their length (ADR-0014).
            "history": {
                "days": len(entry.runtime_data.history.days),
                "energy_days": len(entry.runtime_data.history.energies),
            },
        },
        TO_REDACT,
    )


def _options(entry: IntegrationConfigEntry) -> dict[str, Any]:
    """The options, of house, grid, battery and prices only which are set.

    A price, the cost of the plant and when it was built are private, and so is
    how the sensors are called (ADR-0013, ADR-0015).
    """
    options = dict(entry.options)
    if CONF_ENERGY in options:
        options[CONF_ENERGY] = dict.fromkeys(options[CONF_ENERGY], True)
    return options


def _twin_data(data: TwinData) -> dict[str, Any]:
    """What helps with a bug report, and nothing that gives away the sun.

    Left out on purpose: the light components, the irradiance and expected
    power of surfaces, facades and panels, the shading at the current sun
    position, the outlook, the forecast curves and energies, the sunshine
    duration.
    """
    plant = data.plant
    energy = data.forecast_energy
    return {
        "plant": {
            "reason": plant.reason,
            "valid": plant.valid,
            "model_error": plant.model_error,
            "facades": len(plant.facades),
            "surfaces": {
                key: {"performance": state.performance}
                for key, state in plant.surfaces.items()
            },
            "panels": {
                key: {"learned": state.learned, "performance": state.performance}
                for key, state in plant.panels.items()
            },
        },
        "curtailed": data.curtailed,
        "sunshine": data.sunshine,
        "threshold": data.threshold,
        "demand": dict(data.demand),
        "panel_problems": {k: dict(v) for k, v in data.panel_problems.items()},
        "efficiency": {k: asdict(v) for k, v in data.efficiency.items()},
        "forecast_source": data.forecast_source,
        "forecast_age": data.forecast_age,
        # Whether a value exists, not the value: the energy of a day follows the
        # length of the day.
        "forecast_energy": (
            None
            if energy is None
            else {
                "today": energy.today is not None,
                "remaining_today": energy.remaining_today is not None,
                "tomorrow": energy.tomorrow is not None,
                "hindsight": {
                    "plant" if key is None else key: asdict(hindsight)
                    for key, hindsight in energy.hindsight.items()
                },
            }
        ),
        "score": asdict(data.score) if data.score else None,
        "outlook_facades": len(data.outlook),
        # The share only: the hours of a whole day are about the length of the
        # day, and that gives away the latitude.
        "station": (
            {
                "today": data.station.today.share,
                "yesterday": data.station.yesterday.share,
            }
            if data.station
            else None
        ),
    }


def _forecast(coordinator: IntegrationCoordinator) -> dict[str, Any] | None:
    """State of the weather source: how old, how much, and the last error."""
    if (forecast := coordinator.forecast) is None:
        return None
    intervals = forecast.intervals(dt_util.utcnow())
    return {
        "source": forecast.source,
        "age_minutes": (
            None
            if forecast.updated is None
            else int((dt_util.utcnow() - forecast.updated).total_seconds() // 60)
        ),
        "intervals": len(intervals),
        "failures": forecast.failures,
        "last_error": forecast.last_error,
    }
