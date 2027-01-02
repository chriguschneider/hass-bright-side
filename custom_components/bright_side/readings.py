"""What a sensor says right now, in the units the calculation uses."""

from __future__ import annotations

import math

from homeassistant.const import (
    ATTR_UNIT_OF_MEASUREMENT,
    STATE_UNAVAILABLE,
    STATE_UNKNOWN,
    UnitOfPower,
)
from homeassistant.core import HomeAssistant, State
from homeassistant.util.unit_conversion import PowerConverter


def number_of(state: State | None) -> tuple[float, str | None] | None:
    """The value and unit of a state, None when it has nothing to say."""
    if state is None or state.state in (STATE_UNKNOWN, STATE_UNAVAILABLE):
        return None
    try:
        value = float(state.state)
    except ValueError:
        return None
    if not math.isfinite(value):
        return None
    return value, state.attributes.get(ATTR_UNIT_OF_MEASUREMENT)


def number(
    hass: HomeAssistant, entity_id: str | None
) -> tuple[float, str | None] | None:
    """The value and unit of a sensor."""
    return number_of(hass.states.get(entity_id)) if entity_id else None


def watts(hass: HomeAssistant, entity_id: str | None) -> float | None:
    """The power of a sensor in W; one without a unit is taken for W."""
    if (given := number(hass, entity_id)) is None:
        return None
    value, unit = given
    if unit in PowerConverter.VALID_UNITS:
        return PowerConverter.convert(value, unit, UnitOfPower.WATT)
    return value
