"""The light of the twin against a weather station nearby (ADR-0010).

Both sides are filed in ten-minute buckets. A bucket is compared when the
station and the twin each covered all of it, without a gap; every other bucket
is left out on both sides. An hourly station value is compared only when the
twin covered the whole hour.

A station value comes in one of three forms:

- the mean of the ten minutes that ended at a known measurement time,
- a live reading that covers the time since the report before,
- the mean of the last full hour before it arrived (hourly stations).

The station has its own clouds and its own horizon, so a single hour says
little. A day that is clearly off points at a wrong efficiency or horizon.
"""

from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime, timedelta
from typing import Any

from .score import MAX_GAP

BUCKET = timedelta(minutes=10)
HOUR = timedelta(hours=1)
# Long enough for yesterday in every time zone.
KEEP = timedelta(days=3)


@dataclass(frozen=True, slots=True)
class Difference:
    """How far the twin was off the station over the time both describe."""

    # (twin - station) / station; positive: the twin saw more light.
    share: float | None = None
    # Length of all compared time.
    hours: float = 0.0


def _bucket(moment: datetime) -> datetime:
    return moment.replace(
        minute=moment.minute - moment.minute % 10, second=0, microsecond=0
    )


def _hour(moment: datetime) -> datetime:
    return moment.replace(minute=0, second=0, microsecond=0)


class _Buckets:
    """Covered time and its light in W/m² * s, per ten minutes."""

    def __init__(self) -> None:
        self.covered: dict[datetime, timedelta] = {}
        self.light: dict[datetime, float] = {}

    def add(self, start: datetime, end: datetime, value: float) -> None:
        while start < end:
            bucket = _bucket(start)
            stop = min(bucket + BUCKET, end)
            self.covered[bucket] = self.covered.get(bucket, timedelta()) + stop - start
            self.light[bucket] = (
                self.light.get(bucket, 0.0) + value * (stop - start).total_seconds()
            )
            start = stop

    def full(self, bucket: datetime) -> bool:
        return self.covered.get(bucket, timedelta()) >= BUCKET

    def prune(self, oldest: datetime) -> None:
        for table in (self.covered, self.light):
            for bucket in [b for b in table if b < oldest]:
                del table[bucket]


class StationComparison:
    """The twin's global light beside that of a station, per ten minutes."""

    def __init__(self) -> None:
        self._twin = _Buckets()
        self._station = _Buckets()
        # Start of the hour -> the hourly station's mean in W/m².
        self._hours: dict[datetime, float] = {}
        self._last: datetime | None = None
        self._last_report: datetime | None = None
        # The latest measurement time filed; the same one again changes nothing.
        self._measured: datetime | None = None

    def observe(self, now: datetime, ghi: float | None) -> None:
        """Global light of the twin now; None while it is not valid.

        A reading counts for the time since the one before. After an invalid
        reading, a restart or a longer gap that time stays uncovered, and so
        its buckets are left out.
        """
        last, self._last = self._last, now
        if ghi is None or last is None or not timedelta() < now - last <= MAX_GAP:
            return
        self._twin.add(last, now, ghi)
        self._prune(now)

    def measured(self, end: datetime, value: float) -> None:
        """The station's mean of the ten minutes that ended at ``end``."""
        if self._measured is not None and end <= self._measured:
            return
        self._measured = end
        self._station.add(end - BUCKET, end, value)
        self._prune(end)

    def live(self, now: datetime, value: float) -> None:
        """A station reading that covers the time since the report before.

        The first report after a restart, and one after a gap longer than the
        limit of ADR-0009, only marks the start.
        """
        last, self._last_report = self._last_report, now
        if last is None or not timedelta() < now - last <= MAX_GAP:
            return
        self._station.add(last, now, value)
        self._prune(now)

    def report(self, now: datetime, value: float) -> None:
        """The hourly station's mean of the hour that ended before ``now``.

        Station values name the end of their hour (docs/upstream.md) and
        arrive after it, so the last full hour is the one they describe.
        """
        self._hours[_hour(now) - HOUR] = value
        self._prune(now)

    def difference(self, start: datetime, end: datetime) -> Difference:
        """Difference over the complete buckets and hours that start in [start, end)."""
        twin = station = seconds = 0.0
        for bucket in self._station.covered:
            if start <= bucket < end and self._station.full(bucket):
                if self._twin.full(bucket):
                    twin += self._twin.light[bucket]
                    station += self._station.light[bucket]
                    seconds += BUCKET.total_seconds()
        for hour, value in self._hours.items():
            buckets = [hour + n * BUCKET for n in range(HOUR // BUCKET)]
            if start <= hour < end and all(self._twin.full(b) for b in buckets):
                twin += sum(self._twin.light[b] for b in buckets)
                station += value * HOUR.total_seconds()
                seconds += HOUR.total_seconds()
        share = (twin - station) / station if station > 0 else None
        return Difference(share, seconds / HOUR.total_seconds())

    def _prune(self, now: datetime) -> None:
        oldest = _hour(now) - KEEP
        self._twin.prune(oldest)
        self._station.prune(oldest)
        for hour in [h for h in self._hours if h < oldest]:
            del self._hours[hour]

    def as_dict(self) -> dict[str, Any]:
        """What survives a restart; the last readings do not."""
        twin, station = self._twin, self._station
        return {
            "buckets": {
                bucket.isoformat(): [
                    twin.covered.get(bucket, timedelta()).total_seconds(),
                    twin.light.get(bucket, 0.0),
                    station.covered.get(bucket, timedelta()).total_seconds(),
                    station.light.get(bucket, 0.0),
                ]
                for bucket in sorted({*twin.covered, *station.covered})
            },
            "hours": {hour.isoformat(): value for hour, value in self._hours.items()},
            "measured": self._measured.isoformat() if self._measured else None,
        }

    def restore(self, saved: dict[str, Any]) -> None:
        """Take back what ``as_dict`` returned.

        The hourly form stored before ten-minute buckets cannot be split and
        is dropped.
        """
        buckets = saved.get("buckets")
        if not isinstance(buckets, dict):
            return
        for key, (covered, light, station_covered, station_light) in buckets.items():
            bucket = datetime.fromisoformat(key)
            for side, seconds, value in (
                (self._twin, covered, light),
                (self._station, station_covered, station_light),
            ):
                if seconds:
                    side.covered[bucket] = timedelta(seconds=seconds)
                    side.light[bucket] = float(value)
        for key, value in saved.get("hours", {}).items():
            self._hours[datetime.fromisoformat(key)] = float(value)
        if measured := saved.get("measured"):
            self._measured = datetime.fromisoformat(measured)
