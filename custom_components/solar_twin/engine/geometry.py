"""Angles between the sun and a tilted plane."""

from __future__ import annotations

from math import cos, radians, sin

from .sun import Sun

# Share of the light the ground throws back. 0.2 is the usual value for grass
# and paving; fresh snow is far higher and is not modelled yet.
ALBEDO = 0.2
# Total solar irradiance outside the atmosphere, Kopp & Lean (2011),
# doi:10.1029/2010GL045777. DNI over it is the anisotropy index of Hay & Davies
# (1980): the share of the sky's light that comes from around the sun.
_SOLAR_CONSTANT = 1361.0
# The light around the sun fades out over the first 6° (cosine 0.1) behind a
# plane instead of vanishing at once; measured, docs/validation.md.
_BEHIND_RAMP = 0.1


def facing(sun: Sun, azimuth: float, tilt: float) -> float:
    """Cosine of the angle between the sun and the plane's normal, with sign.

    Negative while the sun stands behind the plane.
    """
    el, ti = radians(sun.elevation), radians(tilt)
    return sin(el) * cos(ti) + cos(el) * sin(ti) * cos(radians(sun.azimuth - azimuth))


def cos_incidence(sun: Sun, azimuth: float, tilt: float) -> float:
    """Cosine of the angle between the beam and the plane's normal.

    0 when the sun stands below the horizontal or behind the plane.
    """
    if sun.elevation <= 0:
        return 0.0
    return max(facing(sun, azimuth, tilt), 0.0)


def sky_view(tilt: float) -> float:
    """Share of the sky dome a plane sees (isotropic sky)."""
    return (1 + cos(radians(tilt))) / 2


def expected_diffuse_weight(sun: Sun, azimuth: float, tilt: float, dni: float) -> float:
    """Diffuse weight of a plane for what it should deliver, not for the solver.

    With the sun behind it a plane misses the bright sky around the sun and
    sees a darker sky than the isotropic one. A plane facing the sun keeps the
    isotropic weight: adding the light around the sun there made the
    expectation worse (docs/validation.md). The solver stays isotropic
    (ADR-0003).
    """
    behind = min(max(-facing(sun, azimuth, tilt) / _BEHIND_RAMP, 0.0), 1.0)
    sky = sky_view(tilt) * (1 - min(dni / _SOLAR_CONSTANT, 1.0) * behind)
    return sky + ALBEDO * (1 - sky_view(tilt))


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
