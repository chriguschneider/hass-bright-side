"""Direct and diffuse sunlight from surfaces that face different ways.

Every surface sees the same sun and the same sky, only under another angle:

    poa = DNI * cos(incidence) + DHI * sky_view + albedo * GHI * ground_view

With the sun position known this is linear in two unknowns, DNI and DHI, so
two surfaces of different orientation are enough and more make it robust.

Two things that do not work, so nobody retries them (ADR-0003):

- Fitting the efficiency together with the light. Scaling every efficiency by
  c and the light by 1/c gives the same fit, so the solution drifts away.
- A circumsolar (Hay-Davies) sky inside the solver. It feeds back on itself
  and the beam runs away.
"""

from __future__ import annotations

from collections.abc import Sequence
from dataclasses import dataclass
from math import radians, sin

from .clearsky import clear_sky_dni, clear_sky_ghi, max_dni
from .geometry import ALBEDO, sky_view
from .sun import Sun

# Below this the clear-sky curve is extrapolated and a ratio to it is noise.
_INDEX_ELEVATION = 5
# Below this weight no surface sees the sun and only the sky can be solved. A
# free surface contributes about 0.5, a fully shaded set stays below 0.005.
_MIN_BEAM_WEIGHT = 0.02
# sin² of the angle between the two columns of the system. Close to 0 every
# surface sees sun and sky in the same proportion (an east/west roof at noon)
# and the split between the two would be noise.
_MIN_SEPARATION = 0.02


@dataclass(frozen=True, slots=True)
class Row:
    """One surface's equation: ``beam * DNI + diffuse * DHI = poa``."""

    beam: float
    diffuse: float
    poa: float


@dataclass(frozen=True, slots=True)
class Light:
    """The light of sun and sky, independent of any surface."""

    dni: float
    dhi: float
    ghi: float
    direct_horizontal: float
    clear_sky_dni: float
    # GHI as a share of a cloudless sky; None while the sun is too low.
    clear_sky_index: float | None


def coefficients(
    sun: Sun, cos_inc: float, tilt: float, transmission: float = 1.0
) -> tuple[float, float]:
    """Return the beam and diffuse weight of a plane.

    ``transmission`` is the share of the beam that reaches the plane past
    trees, chimneys and neighbours. The sky and the ground are not shaded.
    """
    ground = 1 - sky_view(tilt)
    sin_el = max(sin(radians(sun.elevation)), 0.0)
    beam = transmission * cos_inc + ALBEDO * sin_el * ground
    return beam, sky_view(tilt) + ALBEDO * ground


def make_light(sun: Sun, dni: float, dhi: float) -> Light:
    """Complete the derived values from beam and diffuse light."""
    beam = dni * max(sin(radians(sun.elevation)), 0.0)
    clear = clear_sky_ghi(sun)
    ghi = beam + dhi
    return Light(
        dni=dni,
        dhi=dhi,
        ghi=ghi,
        direct_horizontal=beam,
        clear_sky_dni=clear_sky_dni(sun),
        clear_sky_index=(
            ghi / clear if sun.elevation >= _INDEX_ELEVATION else None
        ),
    )


def light_from_horizontal(sun: Sun, ghi: float, dhi: float) -> Light:
    """Split global and diffuse radiation on a horizontal plane (a forecast).

    The beam is what the sky does not explain, seen from straight on. Low sun
    amplifies every error of the forecast by 1/sin(elevation), so the beam is
    held to the same ceiling as the solved one.
    """
    ghi = max(ghi, 0.0)
    dhi = min(max(dhi, 0.0), ghi)
    sin_el = sin(radians(sun.elevation))
    dni = (ghi - dhi) / sin_el if sin_el > 0 else 0.0
    return make_light(sun, min(dni, max_dni(sun)), dhi)


def _normal(rows: Sequence[Row]) -> tuple[float, float, float, float, float]:
    """Sums of the normal equations of the least-squares fit."""
    return (
        sum(r.beam * r.beam for r in rows),
        sum(r.beam * r.diffuse for r in rows),
        sum(r.diffuse * r.diffuse for r in rows),
        sum(r.beam * r.poa for r in rows),
        sum(r.diffuse * r.poa for r in rows),
    )


def fit(rows: Sequence[Row]) -> tuple[float, float] | None:
    """Beam and diffuse light by least squares, without any physical limit.

    Returns None when the surfaces cannot tell sun and sky apart, or no
    surface sees the sun.
    """
    s11, s12, s22, b1, b2 = _normal(rows)
    if s22 <= 0 or s11 < _MIN_BEAM_WEIGHT:
        return None
    det = s11 * s22 - s12 * s12
    if det / (s11 * s22) < _MIN_SEPARATION:
        return None
    return (b1 * s22 - b2 * s12) / det, (s11 * b2 - s12 * b1) / det


def solve_light(sun: Sun, rows: Sequence[Row]) -> Light | None:
    """Fit beam and diffuse light to the surfaces (least squares).

    Returns None when the surfaces cannot tell sun and sky apart right now.
    """
    s11, s12, s22, _, b2 = _normal(rows)
    if s22 <= 0:
        return None

    if s11 < _MIN_BEAM_WEIGHT:
        # Night, or every surface behind its own horizon: the beam is not
        # measurable and only the sky is left. Zero is what the surfaces see.
        return make_light(sun, 0.0, max(b2 / s22, 0.0))

    if (fitted := fit(rows)) is None:
        return None
    dni, dhi = fitted
    # The limit of the clearest air, not of a usual clear sky: a beam cut too
    # low is explained as sky light and makes everything else wrong (#76).
    clipped = min(max(dni, 0.0), max_dni(sun))
    if clipped != dni:
        # The beam hit a physical limit: solve the sky again against it.
        dhi = (b2 - s12 * clipped) / s22
    return make_light(sun, clipped, max(dhi, 0.0))
