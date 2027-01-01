"""Hit rate: what the forecast said the evening before, against the day itself.

The last forecast before midnight is kept for the coming day (ADR-0009). When
the day is over it is compared with what the plant measured: the yield of every
surface, the sum of its panels (ADR-0004), and for every facade whether the
direct sun crossed the shading threshold.

A day on which the plant was throttled measures the house, not the light, and a
day with a hole in the measurement or without a forecast has nothing to compare;
both are left out and counted.
"""

from __future__ import annotations

from collections.abc import Callable, Iterable, Mapping, Sequence
from dataclasses import dataclass, field
from datetime import date, datetime, timedelta
from typing import Any

from .caution import Outcome
from .clearsky import clear_sky_day
from .demand import reaches
from .forecast import Step, energy

# Days the error and the hit rate look back (issue #16).
WINDOW = 30
# Days kept. A row is a short string per day, so a year of a large plant stays
# below the 100 KB of issue #16 (tests/test_engine_score.py).
KEEP = 366
# A longer pause between two updates in daylight is a hole in the measured
# energy; the same limit as for the hours of sunshine.
MAX_GAP = timedelta(minutes=20)

CURTAILED = "curtailed"
MISSING = "missing"


@dataclass(frozen=True, slots=True)
class Prediction:
    """What the forecast says about one local day."""

    # Energy per surface in Wh.
    surfaces: dict[str, float]
    # Brightest hourly mean of the direct sun per facade in W/m².
    facades: dict[str, float]


def predict(
    steps: Sequence[Step],
    start: datetime,
    end: datetime,
    latitude: float,
    longitude: float,
) -> Prediction | None:
    """The prediction for [start, end); None where the forecast has a gap."""
    day = energy(steps, start, end, latitude, longitude)
    if day is None:
        return None
    return Prediction(dict(day.surfaces), brightest_hours(steps, start, end))


def brightest_hours(
    steps: Iterable[Step], start: datetime, end: datetime
) -> dict[str, float]:
    """Highest hourly mean of the direct sun per facade.

    Hourly on both sides: a forecast is a mean over its interval, and comparing
    it with single readings would count every gap in the clouds as sun that
    was not announced.
    """
    hours: dict[str, dict[datetime, list[float]]] = {}
    for step in steps:
        low, high = max(step.start, start), min(step.end, end)
        if high <= low:
            continue
        hour = low.replace(minute=0, second=0, microsecond=0)
        seconds = (high - low).total_seconds()
        for facade, value in step.facades.items():
            total = hours.setdefault(facade, {}).setdefault(hour, [0.0, 0.0])
            total[0] += value * seconds
            total[1] += seconds
    return {
        facade: max(s / n for s, n in by_hour.values())
        for facade, by_hour in hours.items()
    }


@dataclass(frozen=True, slots=True)
class Day:
    """One finished day: left out, or forecast and measurement side by side."""

    left_out: str | None = None
    threshold: float | None = None
    # (forecast, measured) energy per surface in Wh.
    surfaces: dict[str, tuple[float | None, float | None]] = field(
        default_factory=dict
    )
    # (forecast, measured) brightest hour per facade in W/m².
    facades: dict[str, tuple[float | None, float | None]] = field(
        default_factory=dict
    )


@dataclass(frozen=True, slots=True)
class Error:
    """How far the forecast yield was off, as a share of the measured yield."""

    # (forecast - measured) / measured of yesterday; positive: too much promised.
    yesterday: float | None = None
    # Sum of the absolute differences over the sum of the measured values, the
    # measure of docs/validation.md, over the last WINDOW days.
    window: float | None = None
    # The same with signs: which way the forecast leans.
    bias: float | None = None


@dataclass(frozen=True, slots=True)
class HitRate:
    """Days of the window on which the facade's sun was announced or seen."""

    hits: int = 0
    missed: int = 0
    in_vain: int = 0
    # Neither announced nor seen.
    quiet: int = 0

    @property
    def rate(self) -> float | None:
        """Share of the days with sun, announced or seen, where both agreed."""
        days = self.hits + self.missed + self.in_vain
        return self.hits / days if days else None


@dataclass(frozen=True, slots=True)
class Score:
    """The hit rate of the last WINDOW days and of yesterday."""

    plant: Error
    surfaces: dict[str, Error]
    facades: dict[str, HitRate]
    days: int = 0
    curtailed: int = 0
    missing: int = 0
    # Why yesterday is left out; None when it counts or is not over yet.
    yesterday_left_out: str | None = None


def _share(difference: float, measured: float) -> float | None:
    return difference / measured if measured > 0 else None


class Scorecard:
    """Keeps the predictions, measures the day and remembers the outcome."""

    def __init__(self, surfaces: Sequence[str], facades: Sequence[str]) -> None:
        self._surfaces = tuple(surfaces)
        self._facades = tuple(facades)
        self._days: dict[str, Day] = {}
        self._pending: dict[str, Prediction] = {}
        self._day = ""
        self._last: datetime | None = None
        self._last_daylight = False
        # Per surface: the last reading and when it was taken.
        self._last_power: dict[str, float] = {}
        self._last_power_at: dict[str, datetime] = {}
        self._reset()

    def _reset(self) -> None:
        self._energy: dict[str, float] = {}
        # Facade -> UTC hour -> [sum of readings, readings].
        self._hours: dict[str, dict[str, list[float]]] = {}
        self._curtailed = False
        self._missing = False
        self._threshold: float | None = None

    @property
    def days(self) -> dict[str, Day]:
        """The finished days by local date."""
        return dict(self._days)

    def predict(self, day: str, prediction: Prediction, today: str) -> None:
        """Keep the latest forecast for a day that has not begun."""
        if day > today:
            self._pending[day] = prediction

    def observe(
        self,
        now: datetime,
        day: str,
        daylight: bool,
        power: Mapping[str, float | None],
        facades: Mapping[str, float],
        curtailed: bool,
        threshold: float,
    ) -> None:
        """Add one moment.

        ``day`` is the local date, ``power`` the measured W per surface (None
        where nothing is known), ``facades`` the direct sun where the light is
        known.
        """
        last = self._last
        gap = last is not None and now - last > MAX_GAP
        if gap and self._last_daylight:
            self._missing = True
        if day != self._day:
            if self._day:
                self._close(day)
            self._reset()
            self._day, self._last_power, self._last_power_at = day, {}, {}
        if daylight and (gap or last is None):
            # The day so far was not seen.
            self._missing = True
        if daylight:
            self._curtailed |= curtailed

        for surface in self._surfaces:
            value = power.get(surface)
            seen = self._last_power_at.get(surface)
            if value is None:
                if not daylight:
                    # Nothing to bridge from once the night has passed unseen.
                    self._last_power.pop(surface, None)
                    self._last_power_at.pop(surface, None)
                elif seen is None or now - seen > MAX_GAP:
                    self._missing = True
                continue
            before = self._last_power.get(surface)
            if seen is not None and before is not None:
                if now - seen > MAX_GAP:
                    self._missing |= daylight
                else:
                    # A short silence is bridged between the readings around it.
                    hours = (now - seen).total_seconds() / 3600
                    added = (max(before, 0.0) + max(value, 0.0)) / 2 * hours
                    self._energy[surface] = self._energy.get(surface, 0.0) + added
            self._last_power[surface] = value
            self._last_power_at[surface] = now
        hour = now.strftime("%H")
        for facade, value in facades.items() if daylight else ():
            total = self._hours.setdefault(facade, {}).setdefault(hour, [0.0, 0])
            total[0] += value
            total[1] += 1

        self._threshold = threshold
        self._last, self._last_daylight = now, daylight

    def _close(self, next_day: str) -> None:
        """File the day that is over, and the days nobody saw."""
        prediction = self._pending.pop(self._day, None)
        if self._curtailed:
            self._days[self._day] = Day(CURTAILED)
        elif self._missing or prediction is None:
            self._days[self._day] = Day(MISSING)
        else:
            self._days[self._day] = Day(
                threshold=self._threshold,
                surfaces={
                    s: (prediction.surfaces.get(s), self._energy.get(s, 0.0))
                    for s in self._surfaces
                },
                facades={
                    f: (prediction.facades.get(f), self._brightest(f))
                    for f in self._facades
                },
            )
        first = date.fromisoformat(self._day) + timedelta(days=1)
        last = date.fromisoformat(next_day)
        first = max(first, last - timedelta(days=KEEP))
        while first < last:
            self._days[first.isoformat()] = Day(MISSING)
            first += timedelta(days=1)
        self._pending = {d: p for d, p in self._pending.items() if d >= next_day}
        oldest = (last - timedelta(days=KEEP)).isoformat()
        self._days = {d: v for d, v in sorted(self._days.items()) if d >= oldest}

    def _brightest(self, facade: str) -> float | None:
        hours = self._hours.get(facade)
        if not hours:
            return None
        return max(s / n for s, n in hours.values())

    def _window(self, today: str) -> dict[str, Day]:
        start = (date.fromisoformat(today) - timedelta(days=WINDOW)).isoformat()
        return {k: d for k, d in self._days.items() if start <= k < today}

    def recent(
        self, today: str
    ) -> list[tuple[str, str | None, tuple[float, float] | None]]:
        """The days behind ``score``: date, why it is left out, plant energies.

        The energies are (forecast, measured) in Wh.
        """
        return [(k, d.left_out, self._pair(d)) for k, d in self._window(today).items()]

    def score(self, today: str) -> Score:
        """The outcome of the WINDOW days before ``today``."""
        end = date.fromisoformat(today)
        window = list(self._window(today).values())
        scored = [d for d in window if d.left_out is None]
        yesterday = self._days.get((end - timedelta(days=1)).isoformat())

        def errors(pairs: Callable[[Day], tuple[float, float] | None]) -> Error:
            known = [p for d in scored if (p := pairs(d)) is not None]
            measured = sum(m for _, m in known)
            last = None
            if yesterday is not None and yesterday.left_out is None:
                last = pairs(yesterday)
            return Error(
                yesterday=None if last is None else _share(last[0] - last[1], last[1]),
                window=_share(sum(abs(f - m) for f, m in known), measured),
                bias=_share(sum(f - m for f, m in known), measured),
            )

        return Score(
            plant=errors(self._pair),
            surfaces={
                s: errors(lambda d, s=s: self._pair(d, s)) for s in self._surfaces
            },
            facades={f: self._hit_rate(f, scored) for f in self._facades},
            days=len(scored),
            curtailed=sum(d.left_out == CURTAILED for d in window),
            missing=sum(d.left_out == MISSING for d in window),
            yesterday_left_out=yesterday.left_out if yesterday else None,
        )

    def _pair(
        self, day: Day, surface: str | None = None
    ) -> tuple[float, float] | None:
        """(forecast, measured) of a surface, or of the plant as their sum."""
        pairs = [
            (f, m)
            for s in (self._surfaces if surface is None else (surface,))
            for f, m in (day.surfaces.get(s, (None, None)),)
            if f is not None and m is not None
        ]
        if not pairs:
            return None
        return sum(f for f, _ in pairs), sum(m for _, m in pairs)

    def outcomes(
        self, surface: str | None, latitude: float, longitude: float
    ) -> list[Outcome]:
        """The scored days of a surface or, with None, of the plant."""
        out = []
        for key, day in self._days.items():
            if day.left_out is not None or (p := self._pair(day, surface)) is None:
                continue
            when = date.fromisoformat(key)
            clear = clear_sky_day(when, latitude, longitude)
            out.append(Outcome(when, p[0] / clear if clear > 0 else 0.0, *p))
        return out

    @staticmethod
    def _hit_rate(facade: str, days: Iterable[Day]) -> HitRate:
        counts = {"hits": 0, "missed": 0, "in_vain": 0, "quiet": 0}
        for day in days:
            forecast, measured = day.facades.get(facade, (None, None))
            if forecast is None or measured is None or day.threshold is None:
                continue
            announced = reaches(forecast, day.threshold)
            seen = reaches(measured, day.threshold)
            if announced and seen:
                counts["hits"] += 1
            elif seen:
                counts["missed"] += 1
            elif announced:
                counts["in_vain"] += 1
            else:
                counts["quiet"] += 1
        return HitRate(**counts)

    def as_dict(self) -> dict[str, Any]:
        """Return a JSON-ready copy; one short string per finished day."""
        return {
            "surfaces": list(self._surfaces),
            "facades": list(self._facades),
            "days": {d: self._row(v) for d, v in self._days.items()},
            "pending": {
                d: {"surfaces": p.surfaces, "facades": p.facades}
                for d, p in self._pending.items()
            },
            "day": self._day,
            "last": self._last.isoformat() if self._last else None,
            "daylight": self._last_daylight,
            "power": dict(self._last_power),
            "power_at": {s: t.isoformat() for s, t in self._last_power_at.items()},
            "energy": dict(self._energy),
            "hours": {f: dict(h) for f, h in self._hours.items()},
            "curtailed": self._curtailed,
            "missing": self._missing,
            "threshold": self._threshold,
        }

    def _row(self, day: Day) -> str:
        """``threshold;forecast/measured,...;forecast/measured,...``, rounded."""
        if day.left_out is not None:
            return day.left_out

        def pairs(values: Mapping[str, tuple[float | None, float | None]], ids):
            return ",".join(
                "/".join(_number(v) for v in values.get(i, (None, None)))
                for i in ids
            )

        return ";".join(
            (
                _number(day.threshold),
                pairs(day.surfaces, self._surfaces),
                pairs(day.facades, self._facades),
            )
        )

    def restore(self, data: Mapping[str, Any]) -> None:
        """Take over what ``as_dict`` wrote; removed surfaces and facades drop."""
        surfaces = list(data.get("surfaces", ()))
        facades = list(data.get("facades", ()))
        self._days = {
            d: _parse(row, surfaces, facades, self._surfaces, self._facades)
            for d, row in data.get("days", {}).items()
        }
        self._pending = {
            d: Prediction(
                {s: float(v) for s, v in p["surfaces"].items() if s in self._surfaces},
                {f: float(v) for f, v in p["facades"].items() if f in self._facades},
            )
            for d, p in data.get("pending", {}).items()
        }
        self._day = data.get("day", "")
        last = data.get("last")
        self._last = datetime.fromisoformat(last) if last else None
        self._last_daylight = bool(data.get("daylight", False))
        self._last_power = {
            s: float(v)
            for s, v in data.get("power", {}).items()
            if s in self._surfaces
        }
        # Older data has no per-surface times: the last update stands in.
        at = data.get("power_at", {})
        self._last_power_at = {
            s: datetime.fromisoformat(at[s]) if s in at else self._last
            for s in self._last_power
            if s in at or self._last is not None
        }
        self._energy = {
            s: float(v)
            for s, v in data.get("energy", {}).items()
            if s in self._surfaces
        }
        self._hours = {
            f: {h: [float(t[0]), int(t[1])] for h, t in hours.items()}
            for f, hours in data.get("hours", {}).items()
            if f in self._facades
        }
        self._curtailed = bool(data.get("curtailed", False))
        self._missing = bool(data.get("missing", False))
        threshold = data.get("threshold")
        self._threshold = None if threshold is None else float(threshold)


def _number(value: float | None) -> str:
    return "" if value is None else str(round(value))


def _value(text: str) -> float | None:
    return float(text) if text else None


def _parse(
    row: str,
    surfaces: Sequence[str],
    facades: Sequence[str],
    known_surfaces: Sequence[str],
    known_facades: Sequence[str],
) -> Day:
    if row in (CURTAILED, MISSING):
        return Day(row)
    threshold, surface_pairs, facade_pairs = row.split(";")

    def pairs(text: str, ids: Sequence[str], known: Sequence[str]):
        values = text.split(",") if text else []
        out = {}
        for i, pair in zip(ids, values, strict=False):
            if i in known:
                forecast, measured = pair.split("/")
                out[i] = (_value(forecast), _value(measured))
        return out

    return Day(
        threshold=_value(threshold),
        surfaces=pairs(surface_pairs, surfaces, known_surfaces),
        facades=pairs(facade_pairs, facades, known_facades),
    )
