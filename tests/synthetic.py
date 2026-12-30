"""An invented plant under an invented sky.

Tests never carry readings, coordinates or the layout of a real house
(ADR-0002). This module computes what panels would deliver in a given light,
so a test can check that the twin finds that light again.
"""

from __future__ import annotations

from collections.abc import Mapping
from datetime import UTC, datetime

from custom_components.bright_side.engine.geometry import cos_incidence
from custom_components.bright_side.engine.light import coefficients
from custom_components.bright_side.engine.plant import Surface, _to_power
from custom_components.bright_side.engine.sun import Sun, sun_position

# The Royal Observatory: a place, not a home.
LATITUDE, LONGITUDE = 51.4779, 0.0
MORNING = datetime(2026, 6, 21, 9, 0, tzinfo=UTC)
NOON = datetime(2026, 6, 21, 12, 0, tzinfo=UTC)
NIGHT = datetime(2026, 6, 21, 0, 0, tzinfo=UTC)
AMBIENT = 18.0


def sun(when: datetime) -> Sun:
    """Sun over the observatory."""
    return sun_position(when, LATITUDE, LONGITUDE)


def power(
    surface: Surface,
    where: Sun,
    dni: float,
    dhi: float,
    transmission: float | None = None,
    peak: float | None = None,
) -> float:
    """Power of a surface (or of one of its panels, via ``peak``) in W."""
    if transmission is None:
        skyline = surface.horizon.elevation(where.azimuth)
        transmission = float(where.elevation >= skyline)
    cos_inc = cos_incidence(where, surface.azimuth, surface.tilt)
    beam, diffuse = coefficients(where, cos_inc, surface.tilt, transmission)
    return _to_power(
        beam * dni + diffuse * dhi,
        peak or surface.peak_power,
        surface.efficiency,
        AMBIENT,
    )


def powers(
    surfaces: tuple[Surface, ...], where: Sun, dni: float, dhi: float
) -> Mapping[str, float]:
    """Power of every surface."""
    return {s.id: power(s, where, dni, dhi) for s in surfaces}
