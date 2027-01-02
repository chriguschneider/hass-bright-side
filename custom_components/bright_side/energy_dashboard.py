"""What the Energy dashboard of Home Assistant already knows (ADR-0015).

Its preferences may name the sensors Bright Side asks for. They are only read,
to fill in a form that somebody then checks and sends.
"""

from __future__ import annotations

from collections.abc import Mapping
from typing import Any

from homeassistant.core import HomeAssistant

from .const import (
    BATTERY_CHARGES,
    BATTERY_DISCHARGES,
    CONF_BATTERY_CHARGING,
    CONF_BATTERY_DISCHARGING,
    CONF_BATTERY_POSITIVE,
    CONF_BATTERY_POWER,
    CONF_BUY_PRICE,
    CONF_BUY_PRICE_ENTITY,
    CONF_GRID_EXPORT,
    CONF_GRID_IMPORT,
    CONF_GRID_POSITIVE,
    CONF_GRID_POWER,
    CONF_SELL_PRICE,
    CONF_SELL_PRICE_ENTITY,
    GRID_BUYS,
    GRID_SELLS,
)


def _power(
    source: Mapping[str, Any],
    one: str,
    positive: str,
    usual: str,
    other: str,
    into: str,
    out: str,
) -> dict[str, Any]:
    """The sensors of a source for the power both ways.

    ``stat_rate`` alone may be a helper Home Assistant made from the others, so
    what was chosen (``power_config``) comes first. A positive value is what comes
    into the house (``homeassistant/components/energy/data.py``).
    """
    chosen = source.get("power_config") or {}
    if chosen.get("stat_rate_from") and chosen.get("stat_rate_to"):
        return {into: chosen["stat_rate_from"], out: chosen["stat_rate_to"]}
    if sensor := chosen.get("stat_rate_inverted"):
        return {one: sensor, positive: other}
    if sensor := chosen.get("stat_rate") or source.get("stat_rate"):
        return {one: sensor, positive: usual}
    return {}


def _from_grid(source: Mapping[str, Any]) -> dict[str, Any]:
    # Up to 2026.2 a grid is a list of meters for each way, later it is one.
    power = (source.get("power") or [source])[0]
    bought = (source.get("flow_from") or [source])[0]
    sold = (source.get("flow_to") or [{}])[0]
    return {
        **_power(
            power,
            CONF_GRID_POWER,
            CONF_GRID_POSITIVE,
            GRID_BUYS,
            GRID_SELLS,
            CONF_GRID_IMPORT,
            CONF_GRID_EXPORT,
        ),
        CONF_BUY_PRICE_ENTITY: bought.get("entity_energy_price"),
        CONF_BUY_PRICE: bought.get("number_energy_price"),
        CONF_SELL_PRICE_ENTITY: sold.get("entity_energy_price")
        or source.get("entity_energy_price_export"),
        CONF_SELL_PRICE: sold.get("number_energy_price")
        if sold
        else source.get("number_energy_price_export"),
    }


def _from_battery(source: Mapping[str, Any]) -> dict[str, Any]:
    return _power(
        source,
        CONF_BATTERY_POWER,
        CONF_BATTERY_POSITIVE,
        BATTERY_DISCHARGES,
        BATTERY_CHARGES,
        CONF_BATTERY_DISCHARGING,
        CONF_BATTERY_CHARGING,
    )


async def async_suggestions(hass: HomeAssistant) -> dict[str, Any]:
    """What could be filled in; empty when nothing is known for sure.

    With two grids or batteries nobody can say which one is meant.
    """
    if "energy" not in hass.config.components:
        return {}
    # Here, so that nothing of it is loaded where it is not used.
    from homeassistant.components.energy.data import async_get_manager

    manager = await async_get_manager(hass)
    sources = (manager.data or {}).get("energy_sources", [])
    found: dict[str, Any] = {}
    for kind, read in (("grid", _from_grid), ("battery", _from_battery)):
        given = [source for source in sources if source["type"] == kind]
        if len(given) == 1:
            found |= read(given[0])
    return {
        key: value
        for key, value in found.items()
        if value is not None
        # A statistic can come from elsewhere and is no sensor then.
        and (not key.endswith("_entity") or hass.states.get(value) is not None)
    }
