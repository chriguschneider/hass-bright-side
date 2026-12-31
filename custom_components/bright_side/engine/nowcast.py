"""Move the next hours of a forecast towards what the plant measures now.

The measured light is turned into two ratios to the cloudless sky, the
clear-sky index ``k = ghi / clear_sky_ghi`` and the beam index
``b = dni / clear_sky_dni``. For an interval whose middle lies ``h`` hours
ahead, each forecast ratio moves towards the measured one by ``0.5 ** h``;
beyond six hours the forecast is left alone. The blend is towards the measured
level, not by adding the present error: adding was worse at every horizon.
Measured: docs/validation.md.
"""

from __future__ import annotations

from collections.abc import Iterable
from dataclasses import dataclass
from datetime import datetime, timedelta
from math import radians, sin

from .clearsky import clear_sky_dni, clear_sky_ghi
from .light import Light, light_from_horizontal
from .sun import Sun, sun_position

# Half-life of the measurement, chosen out of 0.75, 1, 1.5, 2, 3 and 4 hours
# (docs/validation.md).
HALF_LIFE = timedelta(hours=1)
# Beyond this the forecast is untouched.
HORIZON = timedelta(hours=6)
# The level is the mean of the valid light in this window ...
WINDOW = timedelta(minutes=60)
# ... and needs at least this much of it.
MIN_VALID = timedelta(minutes=15)
# Below this the ratios to the clear sky are noise.
MIN_ELEVATION = 6.0
# Clearest air over a usual clear sky, at most. The limit on the solved beam is
# up to 1.6 times the usual clear sky at 6°; an error of the solver there must
# not be carried into the next hours. Tighter caps cost accuracy in winter
# (docs/validation.md).
_MAX_BEAM_INDEX = 1.2
# A longer gap between two updates (a restart) counts as nothing.
_MAX_STEP = timedelta(minutes=20)


@dataclass(frozen=True, slots=True)
class Level:
    """Measured light as ratios to the clear sky."""

    k: float  # global
    b: float  # direct normal


@dataclass(frozen=True, slots=True)
class _Sample:
    time: datetime
    duration: timedelta
    k: float
    b: float


class Nowcast:
    """The clear-sky ratios of the last hour of valid light."""

    def __init__(self) -> None:
        self._samples: list[_Sample] = []
        self._last: datetime | None = None

    def observe(self, now: datetime, sun: Sun, light: Light | None) -> None:
        """Add one measurement; ``light`` is None while it cannot be trusted.

        A sample stands for the time since the previous update, so the mean
        is a mean over time even when the update interval changes.
        """
        step = timedelta() if self._last is None else now - self._last
        self._last = now
        self._samples = [s for s in self._samples if s.time > now - WINDOW]
        if light is None or sun.elevation < MIN_ELEVATION:
            return
        if not timedelta() < step <= _MAX_STEP:
            return
        clear_ghi, clear_dni = clear_sky_ghi(sun), clear_sky_dni(sun)
        self._samples.append(
            _Sample(
                now,
                step,
                light.ghi / clear_ghi,
                min(light.dni / clear_dni, _MAX_BEAM_INDEX),
            )
        )

    def level(self, now: datetime, elevation: float) -> Level | None:
        """Mean ratios of the last hour; None without enough valid light."""
        if elevation < MIN_ELEVATION:
            return None
        start = now - WINDOW
        weights = [
            (min(s.duration, s.time - start).total_seconds(), s)
            for s in self._samples
            if start < s.time <= now
        ]
        total = sum(w for w, _ in weights)
        if total < MIN_VALID.total_seconds():
            return None
        return Level(
            k=sum(w * s.k for w, s in weights) / total,
            b=sum(w * s.b for w, s in weights) / total,
        )


def weight(hours: float) -> float:
    """Share of the measurement in an interval ``hours`` ahead."""
    if hours > HORIZON / timedelta(hours=1):
        return 0.0
    return 0.5 ** (max(hours, 0.0) / (HALF_LIFE / timedelta(hours=1)))


def correct(
    intervals: Iterable[tuple[datetime, datetime, float, float]],
    level: Level,
    now: datetime,
    latitude: float,
    longitude: float,
) -> list[tuple[datetime, datetime, float, float]]:
    """Blend the measured level into (start, end, global, diffuse) in W/m².

    Global and beam are blended separately with the same weight; the
    horizontal beam is capped at the global radiation and diffuse is the rest.
    Intervals that have ended or lie beyond the horizon are returned as they
    are.
    """
    out = []
    for start, end, ghi, dhi in intervals:
        middle = start + (end - start) / 2
        share = weight((middle - now) / timedelta(hours=1))
        sun = sun_position(middle, latitude, longitude)
        clear_ghi, clear_dni = clear_sky_ghi(sun), clear_sky_dni(sun)
        if end <= now or share == 0 or clear_ghi <= 0:
            out.append((start, end, ghi, dhi))
            continue
        ghi = max(ghi, 0.0)
        k = ghi / clear_ghi
        b = light_from_horizontal(sun, ghi, dhi).dni / clear_dni
        k += share * (level.k - k)
        b += share * (level.b - b)
        ghi = k * clear_ghi
        beam = min(b * clear_dni * sin(radians(sun.elevation)), ghi)
        out.append((start, end, ghi, ghi - beam))
    return out
