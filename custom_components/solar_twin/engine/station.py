"""The light of the twin against a weather station nearby (ADR-0010).

A station reports the mean global radiation of an hour; the twin measures every
few minutes. Only hours that both describe in full are compared: an hour counts
when the station gave its value and the twin had valid light for all of it,
without a gap. Every other hour is left out on both sides.

The station has its own clouds and its own horizon, so a single hour says
little. A day that is clearly off points at a wrong efficiency or horizon.
"""

from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime, timedelta
from typing import Any

from .score import MAX_GAP

HOUR = timedelta(hours=1)
# Long enough for yesterday in every time zone.
KEEP = timedelta(days=3)


@dataclass(frozen=True, slots=True)
class Difference:
    """How far the twin was off the station over the hours both describe."""

    # (twin - station) / station; positive: the twin saw more light.
    share: float | None = None
    hours: int = 0


def _hour(moment: datetime) -> datetime:
    return moment.replace(minute=0, second=0, microsecond=0)


class StationComparison:
    """Hourly means of the twin's global light beside those of a station."""

    def __init__(self) -> None:
        # Start of the hour -> time with valid light, and its sum in W/m² * s.
        self._covered: dict[datetime, timedelta] = {}
        self._light: dict[datetime, float] = {}
        # Start of the hour -> the station's mean in W/m².
        self._station: dict[datetime, float] = {}
        self._last: datetime | None = None

    def observe(self, now: datetime, ghi: float | None) -> None:
        """Global light of the twin now; None while it is not valid.

        A reading counts for the time since the one before. After an invalid
        reading, a restart or a longer gap that time stays uncovered, and so
        its hour is left out.
        """
        last, self._last = self._last, now
        if ghi is None or last is None or not timedelta() < now - last <= MAX_GAP:
            return
        start = last
        while start < now:
            hour = _hour(start)
            end = min(hour + HOUR, now)
            self._covered[hour] = self._covered.get(hour, timedelta()) + end - start
            self._light[hour] = (
                self._light.get(hour, 0.0) + ghi * (end - start).total_seconds()
            )
            start = end
        self._prune(now)

    def report(self, now: datetime, value: float) -> None:
        """The station's mean of the hour that ended before ``now``.

        Station values name the end of their hour (docs/upstream.md) and
        arrive after it, so the last full hour is the one they describe.
        """
        self._station[_hour(now) - HOUR] = value
        self._prune(now)

    def difference(self, start: datetime, end: datetime) -> Difference:
        """Difference over the complete hours that start in [start, end)."""
        twin = station = 0.0
        hours = 0
        for hour, value in self._station.items():
            if not start <= hour < end or self._covered.get(hour, timedelta()) < HOUR:
                continue
            twin += self._light[hour] / HOUR.total_seconds()
            station += value
            hours += 1
        share = (twin - station) / station if station > 0 else None
        return Difference(share, hours)

    def _prune(self, now: datetime) -> None:
        oldest = _hour(now) - KEEP
        for table in (self._covered, self._light, self._station):
            for hour in [h for h in table if h < oldest]:
                del table[hour]

    def as_dict(self) -> dict[str, Any]:
        """What survives a restart; the last reading does not."""
        return {
            hour.isoformat(): [
                self._covered.get(hour, timedelta()).total_seconds(),
                self._light.get(hour, 0.0),
                self._station.get(hour),
            ]
            for hour in sorted({*self._covered, *self._station})
        }

    def restore(self, saved: dict[str, Any]) -> None:
        """Take back what ``as_dict`` returned."""
        for key, (covered, light, station) in saved.items():
            hour = datetime.fromisoformat(key)
            if covered:
                self._covered[hour] = timedelta(seconds=covered)
                self._light[hour] = light
            if station is not None:
                self._station[hour] = station
