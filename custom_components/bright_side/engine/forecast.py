"""Expected power of every panel under a forecast sky.

A weather source delivers global and diffuse radiation on a horizontal plane
per interval (ADR-0005). Every panel is calculated on its own, with its learned
shading or the horizon of its surface, the same way as the expected power of a
measurement; surfaces and the plant are sums of panels (ADR-0004).
"""

from __future__ import annotations

from collections.abc import Callable, Iterable, Sequence
from dataclasses import dataclass, field
from datetime import UTC, datetime, timedelta

from .clearsky import clear_sky_ghi
from .demand import RELEASE_SHARE, reaches
from .geometry import beam_on_plane
from .light import light_from_horizontal
from .plant import DEFAULT_AMBIENT, Plant
from .sun import sun_position

# How finely a gap in the forecast is checked for daylight.
_DARK_CHECK = timedelta(minutes=15)
# A sun that comes later than this is not announced yet.
FIRST_SUN_HORIZON = timedelta(hours=24)
# The power curve comes in the steps other solar forecasts use (issue #12).
CURVE_STEP = timedelta(minutes=15)
# Longer intervals of a source are split into these (ADR-0007).
QUARTER = timedelta(minutes=15)

type Radiation = tuple[datetime, datetime, float, float]


def split(
    intervals: Iterable[Radiation], latitude: float, longitude: float
) -> list[Radiation]:
    """Split every (start, end, global, diffuse) longer than a quarter hour.

    Global and diffuse follow the clear sky in the middle of each quarter and
    keep the mean of the interval: this missed real parts of an hour by 9.7 and
    12.5 %, a flat split by 12.9 and 14.4 % (ADR-0007, docs/validation.md). An interval
    in which the clear sky delivers nothing stays flat; one of a quarter hour
    or less passes through as it is.
    """
    out: list[Radiation] = []
    for item in intervals:
        start, end, ghi, dhi = item
        count = round((end - start) / QUARTER)
        if count <= 1:
            out.append(item)
            continue
        length = (end - start) / count
        starts = [start + length * n for n in range(count)]
        weights = [
            clear_sky_ghi(sun_position(s + length / 2, latitude, longitude))
            for s in starts
        ]
        total = sum(weights)
        for low, weight in zip(starts, weights, strict=True):
            share = count * weight / total if total > 0 else 1.0
            out.append((low, low + length, ghi * share, dhi * share))
    return out


@dataclass(frozen=True, slots=True)
class Step:
    """Mean power in W over [start, end)."""

    start: datetime
    end: datetime
    panels: dict[str, float]
    surfaces: dict[str, float]
    # Mean direct sun on every facade in W/m², the beam only (ADR-0003).
    facades: dict[str, float] = field(default_factory=dict)

    @property
    def total(self) -> float:
        """Power of the whole plant."""
        return sum(self.surfaces.values())

    @property
    def energy(self) -> float:
        """Energy of the whole plant over the interval, in Wh."""
        return self.total * (self.end - self.start).total_seconds() / 3600


def forecast(
    plant: Plant,
    intervals: Iterable[tuple[datetime, datetime, float, float]],
    latitude: float,
    longitude: float,
    ambient: float = DEFAULT_AMBIENT,
) -> list[Step]:
    """Expected power per interval of (start, end, global, diffuse) in W/m².

    The radiation is a mean over the interval, so the sun is taken in its
    middle; at the edge it would stand where it was a whole half step away.
    Learns nothing: the shading maps only change from measurements.
    """
    steps = []
    for start, end, ghi, dhi in intervals:
        sun = sun_position(start + (end - start) / 2, latitude, longitude)
        if sun.elevation <= 0:
            panels = {p: 0.0 for s in plant.surfaces for p in s.units}
            facades = {f.id: 0.0 for f in plant.facades}
        else:
            light = light_from_horizontal(sun, ghi, dhi)
            panels = plant.expected_powers(sun, light, ambient)
            facades = {
                f.id: beam_on_plane(light.dni, sun, f.azimuth, f.tilt)
                for f in plant.facades
            }
        surfaces = {s.id: sum(panels[p] for p in s.units) for s in plant.surfaces}
        steps.append(Step(start, end, panels, surfaces, facades))
    return steps


@dataclass(frozen=True, slots=True)
class Energy:
    """Energy in Wh over a period, per panel and per surface."""

    panels: dict[str, float]
    surfaces: dict[str, float]

    @property
    def total(self) -> float:
        """Energy of the whole plant."""
        return sum(self.surfaces.values())


def energy(
    steps: Sequence[Step],
    start: datetime,
    end: datetime,
    latitude: float,
    longitude: float,
) -> Energy | None:
    """Energy between ``start`` and ``end``; None where the forecast has a gap.

    A step that only partly overlaps counts with that part of its mean power.
    A gap is never filled with 0 (ADR-0006), unless the sun is below the
    horizon all through it: then 0 is not an estimate but a fact.
    """
    panels: dict[str, float] = {}
    surfaces: dict[str, float] = {}
    covered = start
    for step in sorted(steps, key=lambda s: s.start):
        low, high = max(step.start, start), min(step.end, end)
        if high <= low:
            continue
        if low > covered and not dark(covered, low, latitude, longitude):
            return None
        hours = (high - low).total_seconds() / 3600
        for key, power in step.panels.items():
            panels[key] = panels.get(key, 0.0) + power * hours
        for key, power in step.surfaces.items():
            surfaces[key] = surfaces.get(key, 0.0) + power * hours
        covered = max(covered, high)
    if not surfaces or (covered < end and not dark(covered, end, latitude, longitude)):
        return None
    return Energy(panels, surfaces)


def hourly(steps: Iterable[Step]) -> dict[datetime, float]:
    """Energy of the whole plant in Wh per hour, keyed by the start of the hour.

    Steps of a quarter hour fall into the hour they start in.
    """
    hours: dict[datetime, float] = {}
    for step in steps:
        hour = step.start.replace(minute=0, second=0, microsecond=0)
        hours[hour] = hours.get(hour, 0.0) + step.energy
    return dict(sorted(hours.items()))


def _surfaces(step: Step) -> dict[str, float]:
    return step.surfaces


def power_curve(
    steps: Sequence[Step],
    start: datetime,
    end: datetime,
    latitude: float,
    longitude: float,
    part: Callable[[Step], dict[str, float]] = _surfaces,
) -> dict[datetime, dict[str, float]]:
    """Mean power in W per surface for every quarter hour from ``start`` on.

    ``part`` picks something else of a step: its panels, or the direct sun on
    its facades. Keyed by the start of the quarter. Coarser steps are spread over their
    quarters. A quarter the forecast does not cover in daylight is left out: a
    gap is never 0 (ADR-0006), unless the sun is below the horizon.
    """
    # Two local times of one zone add and subtract on the wall clock, which
    # would make the day of a clock change 24 hours long.
    start, end = start.astimezone(UTC), end.astimezone(UTC)
    inside = sorted(
        (s for s in steps if s.end > start and s.start < end), key=lambda s: s.start
    )
    curve: dict[datetime, dict[str, float]] = {}
    moment = start
    while moment < end:
        upto = min(moment + CURVE_STEP, end)
        quarter = [s for s in inside if s.end > moment and s.start < upto]
        if quarter and _complete(quarter, moment, upto, latitude, longitude):
            seconds = (upto - moment).total_seconds()
            power: dict[str, float] = {}
            for step in quarter:
                share = (min(step.end, upto) - max(step.start, moment)).total_seconds()
                for key, value in part(step).items():
                    power[key] = power.get(key, 0.0) + value * share / seconds
            curve[moment] = power
        elif not quarter and dark(moment, upto, latitude, longitude):
            curve[moment] = {}
        moment = upto
    return curve


@dataclass(frozen=True, slots=True)
class Peak:
    """The strongest interval: mean direct sun in W/m² and when it starts."""

    value: float
    at: datetime


@dataclass(frozen=True, slots=True)
class Outlook:
    """What the forecast says about the direct sun on one facade (ADR-0003).

    Each value is None where the forecast cannot say.
    """

    # Mean over the window that starts now, in W/m².
    next_hours: float | None
    # Start of the first interval at the threshold. While the sun is there, the
    # start of the current interval: "now" would change at every update. None
    # when nothing is expected within FIRST_SUN_HORIZON.
    first_sun: datetime | None
    peak_today: Peak | None
    peak_tomorrow: Peak | None


def outlook(
    steps: Sequence[Step],
    facade: str,
    threshold: float,
    now: datetime,
    window: timedelta,
    days: Sequence[tuple[datetime, datetime]],
    latitude: float,
    longitude: float,
    announced: datetime | None = None,
) -> Outlook:
    """Direct sun on a facade in the window after ``now`` and on two local days.

    ``days`` are the bounds of today and tomorrow. A window or day with a gap
    in the forecast has no value; a gap is never filled with 0 (ADR-0006),
    unless the sun is below the horizon all through it.

    ``announced`` is the first sun of the previous call. It stays until the
    forecast there falls below the share of the threshold that also ends the
    shading demand: a passing cloud lowers the measured light, and with it the
    corrected forecast, and would make the time jump back and forth.
    """
    ordered = sorted(steps, key=lambda s: s.start)

    def sunny(step: Step) -> bool:
        # The announced interval or, once that is over, the one after it.
        held = announced is not None and (
            timedelta() <= step.start - announced <= step.end - step.start
        )
        needed = threshold * (RELEASE_SHARE if held else 1)
        return reaches(step.facades.get(facade, 0.0), needed)

    def mean(start: datetime, end: datetime) -> float | None:
        if not _complete(ordered, start, end, latitude, longitude):
            return None
        total = 0.0
        for step in ordered:
            low, high = max(step.start, start), min(step.end, end)
            if high > low:
                total += step.facades.get(facade, 0.0) * (high - low).total_seconds()
        return total / (end - start).total_seconds()

    def peak(start: datetime, end: datetime) -> Peak | None:
        if not _complete(ordered, start, end, latitude, longitude):
            return None
        inside = [s for s in ordered if s.end > start and s.start < end]
        best = max(inside, key=lambda s: s.facades.get(facade, 0.0))
        return Peak(best.facades.get(facade, 0.0), best.start)

    first = next(
        (
            s
            for s in ordered
            if s.end > now and s.start < now + FIRST_SUN_HORIZON and sunny(s)
        ),
        None,
    )
    today, tomorrow = days
    return Outlook(
        next_hours=mean(now, now + window),
        first_sun=None if first is None else first.start,
        peak_today=peak(*today),
        peak_tomorrow=peak(*tomorrow),
    )


def _complete(
    steps: Sequence[Step],
    start: datetime,
    end: datetime,
    latitude: float,
    longitude: float,
) -> bool:
    """Whether the sorted steps leave no gap in daylight between the bounds."""
    covered = start
    seen = False
    for step in steps:
        low, high = max(step.start, start), min(step.end, end)
        if high <= low:
            continue
        if low > covered and not dark(covered, low, latitude, longitude):
            return False
        seen = True
        covered = max(covered, high)
    return seen and (covered >= end or dark(covered, end, latitude, longitude))


def dark(start: datetime, end: datetime, latitude: float, longitude: float) -> bool:
    """Whether the sun stays below the horizon from ``start`` to ``end``."""
    moment = start
    while True:
        if sun_position(moment, latitude, longitude).elevation > 0:
            return False
        if moment >= end:
            return True
        moment = min(moment + _DARK_CHECK, end)
