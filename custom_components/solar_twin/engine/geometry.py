"""Angles between the sun and a tilted plane."""

from __future__ import annotations

from math import cos, radians, sin

from .sun import Sun

# Share of the light the ground throws back. 0.2 is the usual value for grass
# and paving; fresh snow is far higher and is not modelled yet.
ALBEDO = 0.2


def cos_incidence(sun: Sun, azimuth: float, tilt: float) -> float:
    """Cosine of the angle between the beam and the plane's normal.

    0 when the sun stands below the horizontal or behind the plane.
    """
    if sun.elevation <= 0:
        return 0.0
    el, ti = radians(sun.elevation), radians(tilt)
    value = sin(el) * cos(ti) + cos(el) * sin(ti) * cos(radians(sun.azimuth - azimuth))
    return max(value, 0.0)


def sky_view(tilt: float) -> float:
    """Share of the sky dome a plane sees (isotropic sky)."""
    return (1 + cos(radians(tilt))) / 2


def beam_on_plane(dni: float, sun: Sun, azimuth: float, tilt: float) -> float:
    """Direct sunlight on a plane, without the light of the sky.

    Deliberately without the diffuse part: a wall sees half the sky whichever
    way it faces, so the diffuse part is the same number for every facade and
    says nothing about which one the sun is on (ADR-0003).
    """
    return dni * cos_incidence(sun, azimuth, tilt)


def angle_between(a: tuple[float, float], b: tuple[float, float]) -> float:
    """Cosine of the angle between two planes given as (azimuth, tilt)."""
    ta, tb = radians(a[1]), radians(b[1])
    return cos(ta) * cos(tb) + sin(ta) * sin(tb) * cos(radians(a[0] - b[0]))
