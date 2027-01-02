"""The digital twin: from panel readings to light, facades and expectations.

The panel is the smallest unit, a surface is a group of panels with the same
orientation (ADR-0004). A surface without a reading per panel is calculated
as one panel under the surface's ID: it learns its shading the same way.
"""

from __future__ import annotations

from collections.abc import Callable, Mapping, Sequence
from dataclasses import dataclass, field
from enum import StrEnum
from math import isclose, radians, sin

from .calibration import Calibration
from .clearsky import clear_sky_dni
from .geometry import (
    angle_between,
    beam_on_plane,
    cos_incidence,
    expected_diffuse_weight,
)
from .horizon import FLAT, Horizon
from .light import Light, Row, coefficients, fit, make_light, solve_light
from .monitor import PanelMonitor
from .shading import BIN_ELEVATION, ShadingMap
from .sun import Sun

DEFAULT_EFFICIENCY = 0.9
DEFAULT_AMBIENT = 20.0

# Crystalline silicon loses about 0.35 % per kelvin above 25 °C, and a panel
# runs about 30 K above the air at 1000 W/m².
_TEMPERATURE_COEFFICIENT = -0.0035
_HEATING = 0.03

# Surfaces closer than about 15° to each other count as one orientation.
_SAME_ORIENTATION = 0.966
# Daylight with less than 1.5 W per kWp on every surface is missing data (a
# template reload counting down to zero, a plant that is switched off) or
# snow, not weather: even a dark winter sky delivers more.
BLACKOUT_ELEVATION = 10
_BLACKOUT = 1.5
# Shading of a panel is only visible while the sun is strong and stands well
# in front of the panel.
LEARN_DNI = 300
LEARN_COS = 0.1
# Lower sun teaches nothing: the skyline runs through the lowest bin of the
# map (engine/shading.py), and one value for the sun before and behind it would
# override the horizon that was set.
LEARN_ELEVATION = BIN_ELEVATION
# Share of the beam in the global light from which the sky counts as clear for
# the calibration: a cloudless sky with the sun above 30°. Lower sun rarely
# reaches it, which keeps the least certain part of the clear-sky curve out.
_CLEAR_BEAM_SHARE = 0.87
# Below this there is nothing meaningful to compare a measurement with.
_COMPARE_MIN = 100
# A shaded panel still sees the sky. One that delivers less than half of the
# sky's light is broken or covered, which must not be learned as shade.
_FAULT_SHARE = 0.5


class Reason(StrEnum):
    """Why the light is trusted or not."""

    OK = "ok"
    NO_DATA = "no_data"
    ONE_ORIENTATION = "one_orientation"
    GEOMETRY = "geometry"
    BLACKOUT = "blackout"
    CURTAILED = "curtailed"


@dataclass(frozen=True, slots=True, kw_only=True)
class Surface:
    """Panels with the same orientation."""

    id: str
    azimuth: float
    tilt: float
    peak_power: float
    efficiency: float = DEFAULT_EFFICIENCY
    horizon: Horizon = FLAT
    panels: tuple[str, ...] = ()
    used_for_light: bool = True

    @property
    def units(self) -> tuple[str, ...]:
        """What is calculated on its own: the panels, or the whole surface."""
        return self.panels or (self.id,)

    @property
    def panel_peak(self) -> float:
        """Rated power of one unit."""
        return self.peak_power / len(self.units)


@dataclass(frozen=True, slots=True, kw_only=True)
class Facade:
    """A wall or window plane that is not measured, only calculated."""

    id: str
    azimuth: float
    tilt: float = 90


@dataclass(frozen=True, slots=True, kw_only=True)
class Readings:
    """Measured values in W; None where a sensor has nothing to say."""

    surfaces: Mapping[str, float | None] = field(default_factory=dict)
    panels: Mapping[str, float | None] = field(default_factory=dict)
    ambient: float | None = None
    curtailed: bool = False


@dataclass(frozen=True, slots=True)
class SurfaceState:
    """What a surface measures and what it should measure."""

    irradiance: float | None
    expected_power: float | None = None
    performance: float | None = None


@dataclass(frozen=True, slots=True)
class PanelState:
    """What a panel should deliver, and what stands in its way."""

    # Share of the beam blocked at this sun position; None while the sun is
    # behind the panel or below the horizon.
    shading: float | None = None
    # False while the value comes from the surface's horizon, not the panel.
    learned: bool = False
    expected_power: float | None = None
    performance: float | None = None


@dataclass(frozen=True, slots=True)
class PlantState:
    """Everything known about one moment."""

    sun: Sun
    reason: Reason
    light: Light | None = None
    facades: dict[str, float] = field(default_factory=dict)
    surfaces: dict[str, SurfaceState] = field(default_factory=dict)
    panels: dict[str, PanelState] = field(default_factory=dict)
    model_error: float | None = None

    @property
    def valid(self) -> bool:
        """True while the light can be trusted."""
        return self.reason is Reason.OK


def _temperature_factor(ambient: float, irradiance: float) -> float:
    cell = ambient + _HEATING * irradiance
    return 1 + _TEMPERATURE_COEFFICIENT * (cell - 25)


def _to_irradiance(
    power: float, peak: float, efficiency: float, ambient: float
) -> float:
    """Light in the panel plane that explains the measured power."""
    raw = max(power, 0.0) / peak * 1000 / efficiency
    # The panel is warmed by the light we are looking for; three rounds bring
    # the error below 0.01 %.
    irradiance = raw
    for _ in range(3):
        irradiance = raw / _temperature_factor(ambient, irradiance)
    return irradiance


def _to_power(
    irradiance: float, peak: float, efficiency: float, ambient: float
) -> float:
    """Power a panel delivers in this light."""
    factor = _temperature_factor(ambient, irradiance)
    return irradiance * peak / 1000 * efficiency * factor


def _upper_quartile(values: Sequence[float]) -> float:
    """Combine the panels of a surface into one light reading.

    Shade, dirt and faults only ever make a panel read too low, so the better
    panels are the ones that tell the light. Measured gain over the plain mean:
    docs/validation.md.
    """
    ordered = sorted(values)
    position = 0.75 * (len(ordered) - 1)
    index = int(position)
    upper = ordered[min(index + 1, len(ordered) - 1)]
    return ordered[index] + (upper - ordered[index]) * (position - index)


def _distinct_orientations(surfaces: Sequence[Surface]) -> bool:
    first = surfaces[0]
    return any(
        angle_between((first.azimuth, first.tilt), (s.azimuth, s.tilt))
        < _SAME_ORIENTATION
        for s in surfaces[1:]
    )


def _sky_per_beam(sun: Sun, rows: Sequence[Row]) -> float | None:
    """Diffuse over direct normal light while the sky is clear, else None.

    The same for every efficiency, as long as all are wrong by the same factor.
    Fitted without the ceiling on the beam: it would change the ratio whenever
    the efficiency is set too low, exactly when a suggestion is needed.
    """
    fitted = fit(rows)
    if fitted is None or fitted[0] <= 0 or fitted[1] < 0:
        return None
    dni, dhi = fitted
    beam = dni * sin(radians(sun.elevation))
    if beam < _CLEAR_BEAM_SHARE * (beam + dhi):
        # More sky than a cloudless one has: clouds or haze.
        return None
    return dhi / dni


def read_surfaces(
    surfaces: Sequence[Surface], readings: Readings
) -> tuple[dict[str, float], dict[str, float]]:
    """Light in the plane of every surface, and of every unit, by its power."""
    ambient = DEFAULT_AMBIENT if readings.ambient is None else readings.ambient
    measured: dict[str, float] = {}
    units: dict[str, float] = {}
    for surface in surfaces:
        own = {
            p: _to_irradiance(power, surface.panel_peak, surface.efficiency, ambient)
            for p in surface.panels
            if (power := readings.panels.get(p)) is not None
        }
        units |= own
        if own:
            measured[surface.id] = _upper_quartile(list(own.values()))
        elif (power := readings.surfaces.get(surface.id)) is not None:
            measured[surface.id] = _to_irradiance(
                power, surface.peak_power, surface.efficiency, ambient
            )
        if not surface.panels and surface.id in measured:
            units[surface.id] = measured[surface.id]
    return measured, units


def solve(
    surfaces: Sequence[Surface],
    sun: Sun,
    measured: Mapping[str, float],
    curtailed: bool,
    weights: Callable[[Surface], tuple[float, float]],
) -> tuple[Light | None, Reason, float | None]:
    """The light that explains what the surfaces measure, or why there is none.

    ``weights`` tells how much beam and sky a surface sees: at this moment, or
    on average while the sun moved (engine/shade_history.py).
    """
    if sun.elevation <= 0:
        # Optimizers and inverters often go offline at night. Darkness
        # needs no measurement.
        return make_light(sun, 0.0, 0.0), Reason.OK, None
    used = [s for s in surfaces if s.used_for_light and s.id in measured]
    if not used:
        return None, Reason.NO_DATA, None
    if not _distinct_orientations(used):
        configured = [s for s in surfaces if s.used_for_light]
        missing = _distinct_orientations(configured)
        return None, Reason.NO_DATA if missing else Reason.ONE_ORIENTATION, None
    if sun.elevation > BLACKOUT_ELEVATION and all(
        measured[s.id] < _BLACKOUT for s in used
    ):
        return None, Reason.BLACKOUT, None
    if curtailed:
        # The inverter throttles to what the house uses: the panels no
        # longer measure light.
        return None, Reason.CURTAILED, None

    rows = [Row(*weights(s), measured[s.id]) for s in used]
    light = solve_light(sun, rows)
    if light is None:
        return None, Reason.GEOMETRY, None
    # With two surfaces the fit is exact and proves nothing.
    error = None
    if len(rows) > 2:
        modelled = [r.beam * light.dni + r.diffuse * light.dhi for r in rows]
        total = sum(modelled)
        if total / len(rows) > _COMPARE_MIN:
            off = (abs(r.poa - m) for r, m in zip(rows, modelled, strict=True))
            error = sum(off) / total
    return light, Reason.OK, error


def beam_share(
    own: float, cos_inc: float, ground_beam: float, diffuse: float, light: Light
) -> float | None:
    """Share of the beam that reaches a unit; None if it is broken or covered.

    ``ground_beam`` is the weight of the beam thrown back by the ground, which
    a unit in the shade still gets.
    """
    indirect = ground_beam * light.dni + diffuse * light.dhi
    if own < _FAULT_SHARE * indirect:
        return None
    return (own - indirect) / (cos_inc * light.dni)


def _ratio(measured: float, expected: float) -> float | None:
    return measured / expected if expected >= _COMPARE_MIN else None


class Plant:
    """Surfaces, facades and the learned shading of the panels."""

    def __init__(
        self,
        surfaces: Sequence[Surface],
        facades: Sequence[Facade] = (),
        shading: dict[str, ShadingMap] | None = None,
    ) -> None:
        self.surfaces = tuple(surfaces)
        self.facades = tuple(facades)
        known = shading or {}
        self.shading = {
            p: known.get(p, ShadingMap()) for s in self.surfaces for p in s.units
        }
        self.monitor = PanelMonitor({s.id: s.panels for s in self.surfaces})
        self.calibration = Calibration([s.id for s in self.surfaces])

    def learned_with(self) -> dict[str, dict[str, float | bool]]:
        """What the learned shading and calibration of every surface rest on."""
        return {
            s.id: {
                "azimuth": s.azimuth,
                "tilt": s.tilt,
                "unit_peak": s.panel_peak,
                "efficiency": s.efficiency,
                "per_panel": bool(s.panels),
            }
            for s in self.surfaces
        }

    def carry_over(self, before: Mapping[str, Mapping[str, float]]) -> None:
        """Fit both, learned with the same values: see the two methods below."""
        changes = self._changes(before)
        self._carry_shading(changes)
        self._carry_calibration(changes)

    def carry_over_shading(self, before: Mapping[str, Mapping[str, float]]) -> None:
        """The shading alone, which is stored apart from the calibration."""
        self._carry_shading(self._changes(before))

    def carry_over_calibration(
        self, before: Mapping[str, Mapping[str, float]]
    ) -> None:
        """The calibration alone."""
        self._carry_calibration(self._changes(before))

    def _carry_shading(
        self, changes: list[tuple[Surface, bool, float, bool, bool]]
    ) -> None:
        for surface, moved, _peak, rated, switched in changes:
            if moved or rated or switched:
                for p in surface.units:
                    self.shading[p] = ShadingMap()

    def _carry_calibration(
        self, changes: list[tuple[Surface, bool, float, bool, bool]]
    ) -> None:
        for surface, moved, peak, _rated, switched in changes:
            if moved or switched:
                self.calibration.forget(surface.id)
            elif not isclose(peak, 1.0):
                self.calibration.scale(surface.id, peak)

    def _changes(
        self, before: Mapping[str, Mapping[str, float]]
    ) -> list[tuple[Surface, bool, float, bool, bool]]:
        """How surfaces changed since something was learned (``learned_with``).

        A new direction or tilt moves the sun to other bins and the beam to
        other angles: shading and calibration of the surface start over.

        A new rated power or efficiency turns the same power into another
        light. The learned shading cannot follow by a factor: a shaded bin
        holds mostly sky light, and the surface's light enters the solved
        light. Converted, a map stays 4 to 27 % off one learned anew, far
        beyond the 2 % of issue #60 (tests/test_engine_carry_over.py), so it
        starts over as well. The calibration is taken at 100 % and scales
        exactly with the rated power; a new efficiency leaves it alone, so an
        accepted suggestion is not counted twice. A surface that switches
        between one sensor and one per panel calibrates anew: its unit's rated
        power changes by the panel count while every ratio stays an
        efficiency, so scaling would multiply the suggestion by that count.

        A value missing in ``before`` counts as the present one. Raises on
        unreadable values and then changes nothing.
        """
        changes: list[tuple[Surface, bool, float, bool, bool]] = []
        for surface in self.surfaces:
            if (old := before.get(surface.id)) is None:
                continue
            azimuth = float(old.get("azimuth", surface.azimuth))
            tilt = float(old.get("tilt", surface.tilt))
            peak = float(old.get("unit_peak", surface.panel_peak)) / surface.panel_peak
            efficiency = float(old.get("efficiency", surface.efficiency))
            per_panel = old.get("per_panel", bool(surface.panels))
            if not isinstance(per_panel, bool):
                raise TypeError("per_panel not a bool")
            moved = not (
                isclose(azimuth, surface.azimuth) and isclose(tilt, surface.tilt)
            )
            rated = not (isclose(peak, 1.0) and isclose(efficiency, surface.efficiency))
            switched = per_panel != bool(surface.panels)
            changes.append((surface, moved, peak, rated, switched))
        return changes

    def accept_shade(self, unit: str, sun: Sun, day: str) -> bool:
        """Call what ``unit`` gets today at this sun position its normal shade."""
        return self.shading[unit].accept(sun, day)

    def forget_shade(self, unit: str) -> None:
        """Learn the shading of one unit from the start."""
        self.shading[unit] = ShadingMap()

    def evaluate(
        self, sun: Sun, readings: Readings, day: str, hour: str | None = None
    ) -> PlantState:
        """Work out the state for one moment and learn from it.

        ``day`` is the local date; the shading maps count days, not samples.
        ``hour`` names the local clock hour; without it the efficiency is not
        calibrated.
        """
        ambient = DEFAULT_AMBIENT if readings.ambient is None else readings.ambient
        measured, panels = read_surfaces(self.surfaces, readings)
        light, reason, error = solve(
            self.surfaces,
            sun,
            measured,
            readings.curtailed,
            lambda surface: self._weights(surface, sun),
        )
        if hour is not None:
            ratios = (
                {}
                if light is None
                else self._clear_ratios(sun, readings, measured, ambient)
            )
            self.calibration.observe(hour, ratios)
        seen = {s: SurfaceState(irradiance=v) for s, v in measured.items()}
        if light is None:
            return PlantState(sun, reason, surfaces=seen)

        facades = {
            f.id: beam_on_plane(light.dni, sun, f.azimuth, f.tilt) for f in self.facades
        }
        surface_states: dict[str, SurfaceState] = {}
        panel_states: dict[str, PanelState] = {}
        for surface in self.surfaces:
            surface_states[surface.id] = self._surface(
                surface, sun, light, measured, panels, panel_states, ambient, day
            )
        # The weak-panel check judges only where the shading can be known.
        strong = light.dni if sun.elevation >= LEARN_ELEVATION else 0.0
        self.monitor.observe(
            sun, day, strong, {p: s.performance for p, s in panel_states.items()}
        )
        return PlantState(
            sun, reason, light, facades, surface_states, panel_states, error
        )

    def expected_powers(
        self, sun: Sun, light: Light, ambient: float = DEFAULT_AMBIENT
    ) -> dict[str, float]:
        """Power in W every panel should deliver in this light; learns nothing.

        The same calculation as ``evaluate`` (learned shading, else the
        horizon of the surface), for a light that was not measured.
        """
        return {
            p: _to_power(
                self._expected(surface, p, sun, light),
                surface.panel_peak,
                surface.efficiency,
                ambient,
            )
            for surface in self.surfaces
            for p in surface.units
        }

    def _clear_ratios(
        self,
        sun: Sun,
        readings: Readings,
        measured: dict[str, float],
        ambient: float,
    ) -> dict[str, float]:
        """Measured over clear-sky power at 100 %, per surface (engine/calibration).

        Empty unless the sky is clear right now. Only the ratio of sky to beam
        is taken from the measurement, the beam itself from the clear-sky
        model, so no efficiency enters the reference (ADR-0003).
        """
        clear_dni = clear_sky_dni(sun)
        if clear_dni < LEARN_DNI:
            return {}
        used = [s for s in self.surfaces if s.used_for_light and s.id in measured]
        rows = [Row(*self._weights(s, sun), measured[s.id]) for s in used]
        if (sky := _sky_per_beam(sun, rows)) is None:
            return {}
        # A panel warms up with the light that is really there, not with the
        # light a wrong efficiency makes of its power. Fit once more with the
        # temperature taken at the clear sky, so the ratio does not depend on it.
        rows = [
            Row(
                r.beam,
                r.diffuse,
                r.poa
                * _temperature_factor(ambient, r.poa)
                / _temperature_factor(ambient, clear_dni * (r.beam + r.diffuse * sky)),
            )
            for r in rows
        ]
        if (sky := _sky_per_beam(sun, rows)) is None:
            return {}
        result: dict[str, float] = {}
        for surface in self.surfaces:
            cos_inc = cos_incidence(sun, surface.azimuth, surface.tilt)
            if cos_inc < LEARN_COS or not self._open(surface, sun):
                continue
            beam_weight, diffuse_weight = self._weights(surface, sun, 1.0)
            poa = clear_dni * (beam_weight + diffuse_weight * sky)

            def ratio(power: float, peak: float, poa: float = poa) -> float:
                return max(power, 0.0) / _to_power(poa, peak, 1.0, ambient)

            # The same reading as for the light: shade on a few panels does
            # not count, and learned shading stays out of it (ADR-0004).
            own = [
                ratio(power, surface.panel_peak)
                for p in surface.panels
                if (power := readings.panels.get(p)) is not None
            ]
            if own:
                result[surface.id] = _upper_quartile(own)
            elif (power := readings.surfaces.get(surface.id)) is not None:
                result[surface.id] = ratio(power, surface.peak_power)
        return result

    @staticmethod
    def _open(surface: Surface, sun: Sun) -> float:
        return float(sun.elevation >= surface.horizon.elevation(sun.azimuth))

    def _weights(
        self, surface: Surface, sun: Sun, transmission: float | None = None
    ) -> tuple[float, float]:
        cos_inc = cos_incidence(sun, surface.azimuth, surface.tilt)
        if transmission is None:
            transmission = self._open(surface, sun)
        return coefficients(sun, cos_inc, surface.tilt, transmission)

    def _surface(
        self,
        surface: Surface,
        sun: Sun,
        light: Light,
        measured: dict[str, float],
        panels: dict[str, float],
        states: dict[str, PanelState],
        ambient: float,
        day: str,
    ) -> SurfaceState:
        for p in surface.units:
            states[p] = self._panel(surface, p, sun, light, panels.get(p), ambient)
            self._learn(surface, p, sun, light, panels.get(p), day)
        expected_power = sum(states[p].expected_power or 0 for p in surface.units)
        known = [p for p in surface.units if p in panels]
        total = [self._expected(surface, p, sun, light) for p in known]
        performance = None
        if known:
            performance = _ratio(
                sum(panels[p] for p in known) / len(known), sum(total) / len(total)
            )
        return SurfaceState(measured.get(surface.id), expected_power, performance)

    def _expected(self, surface: Surface, panel: str, sun: Sun, light: Light) -> float:
        shading = self.shading[panel]
        beam, _ = self._weights(surface, sun, shading.transmission(sun))
        # Darker sky opposite the sun; the light itself was solved isotropic.
        diffuse = expected_diffuse_weight(sun, surface.azimuth, surface.tilt, light.dni)
        return shading.gain * (beam * light.dni + diffuse * light.dhi)

    def _panel(
        self,
        surface: Surface,
        panel: str,
        sun: Sun,
        light: Light,
        own: float | None,
        ambient: float,
    ) -> PanelState:
        expected = self._expected(surface, panel, sun, light)
        blocked, learned = None, False
        if cos_incidence(sun, surface.azimuth, surface.tilt) > LEARN_COS / 2:
            share = self.shading[panel].transmission(sun)
            learned = share is not None
            blocked = 1 - (self._open(surface, sun) if share is None else share)
        return PanelState(
            shading=blocked,
            learned=learned,
            expected_power=_to_power(
                expected, surface.panel_peak, surface.efficiency, ambient
            ),
            performance=None if own is None else _ratio(own, expected),
        )

    def _learn(
        self,
        surface: Surface,
        panel: str,
        sun: Sun,
        light: Light,
        own: float | None,
        day: str,
    ) -> None:
        cos_inc = cos_incidence(sun, surface.azimuth, surface.tilt)
        if own is None or light.dni < LEARN_DNI or cos_inc < LEARN_COS:
            return
        if sun.elevation < LEARN_ELEVATION:
            return
        ground_beam, diffuse = self._weights(surface, sun, 0.0)
        share = beam_share(own, cos_inc, ground_beam, diffuse, light)
        if share is not None:
            self.shading[panel].learn(sun, day, share)
