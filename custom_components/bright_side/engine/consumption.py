"""What the house usually uses, hour by hour (ADR-0015).

The same weekday of the last weeks knows the shape of a day: when people get up,
cook and wash. The last seven days know the height: whether it is cold, whether
somebody is away. Together they are closer than either alone
(docs/validation.md).
"""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from dataclasses import dataclass, field
from datetime import date, timedelta

# 5 weeks for the shape and 7 days for the height: measured, docs/validation.md.
WEEKS = 5
RECENT = 7
PAST_DAYS = WEEKS * 7

# Hour of the local clock -> Wh. An hour the clock shows twice is their mean.
type Hours = Mapping[int, float]


@dataclass(frozen=True, slots=True)
class Usual:
    """A usual day, and how many days it rests on."""

    hours: dict[int, float] = field(default_factory=dict)
    # Days with the same weekday behind the shape, and last days behind the
    # height. Without the former the last days give the shape as well.
    weekdays: int = 0
    recent: int = 0


def _means(days: Sequence[Hours]) -> dict[int, float]:
    values: dict[int, list[float]] = {}
    for hours in days:
        for hour, wh in hours.items():
            values.setdefault(hour, []).append(wh)
    return {hour: sum(v) / len(v) for hour, v in values.items()}


def usual(past: Mapping[date, Hours], day: date, today: date) -> Usual:
    """What the house usually uses on ``day``, by the days before ``today``.

    An hour that no day knows is missing, never 0.
    """
    recent = [
        hours
        for n in range(1, RECENT + 1)
        if (hours := past.get(today - timedelta(days=n)))
    ]
    # The last five of this weekday that are over. Seen from today, for tomorrow
    # as well.
    back = (today.weekday() - day.weekday()) % 7 or 7
    same = [
        hours
        for n in range(WEEKS)
        if (hours := past.get(today - timedelta(days=back + 7 * n)))
    ]
    level = _means(recent)
    # Hours the weekday never knew are filled by the last days.
    shape = {**level, **_means(same)}
    # Over the same hours on both sides, so an hour that is missing somewhere
    # does not lower the day.
    used = sum(wh for hours in recent for wh in hours.values())
    shaped = sum(shape[hour] for hours in recent for hour in hours)
    height = used / shaped if shaped > 0 else 1.0
    return Usual(
        hours={hour: wh * height for hour, wh in sorted(shape.items())},
        weekdays=len(same),
        recent=len(recent),
    )
