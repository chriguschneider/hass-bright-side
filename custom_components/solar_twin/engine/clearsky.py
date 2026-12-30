"""What a cloudless sky would deliver."""

from __future__ import annotations

from math import radians, sin

from .sun import Sun

# Extraterrestrial irradiance used by Meinel & Meinel (1976).
_SOLAR_CONSTANT = 1353.0
# A cloudless sky adds about 13 % diffuse light to the beam.
_CLEAR_BEAM_SHARE = 0.87


def clear_sky_dni(sun: Sun) -> float:
    """Direct normal irradiance of a cloudless sky (Meinel & Meinel 1976)."""
    if sun.elevation <= 1:
        return 0.0
    air_mass = 1 / sin(radians(sun.elevation))
    return _SOLAR_CONSTANT * 0.7 ** (air_mass**0.678)


def clear_sky_ghi(sun: Sun) -> float:
    """Global horizontal irradiance of a cloudless sky."""
    if sun.elevation <= 1:
        return 0.0
    return clear_sky_dni(sun) * sin(radians(sun.elevation)) / _CLEAR_BEAM_SHARE
