"""A cautious share of the forecast yield, from days with a similar forecast.

The forecast is off by more on unsettled days than on clear or dull ones, so
one share for every day promises too much exactly when the weather turns. For a
day, this looks at the scored days whose forecast was as bright, and takes the
worst of them. How often that would have held is found by going back: every
past day is judged only by what was known the evening before.

Measured: docs/validation.md.
"""

from __future__ import annotations

from collections.abc import Sequence
from dataclasses import dataclass
from datetime import date, timedelta

# Days a comparison looks back.
LOOK_BACK = 60
# The worst of this many days with the most similar forecast counts.
SIMILAR = 15
# Fewer scored days than this give no value: then nothing is "similar" yet.
MIN_DAYS = 20
# Past days that are judged in hindsight, and how many of them it takes.
JUDGED = 60
MIN_JUDGED = 10


@dataclass(frozen=True, slots=True)
class Outcome:
    """A finished day: forecast and measured yield in Wh."""

    day: date
    # Forecast yield as a share of the clear-sky light of that day. The unit
    # does not matter, only that a bright forecast is above a dull one.
    brightness: float
    forecast: float
    measured: float


@dataclass(frozen=True, slots=True)
class Hindsight:
    """How often the cautious value held on past days."""

    reached: float | None = None
    days: int = 0


def cautious_share(
    outcomes: Sequence[Outcome], before: date, brightness: float
) -> float | None:
    """Share of the forecast to count on, judged by the days before ``before``.

    Can exceed 1 when the forecast keeps promising too little. None with fewer
    than MIN_DAYS days.
    """
    first = before - timedelta(days=LOOK_BACK)
    past = [o for o in outcomes if first <= o.day < before and o.forecast > 0]
    if len(past) < MIN_DAYS:
        return None
    # The nearer day wins a tie, so the result does not depend on the order.
    past.sort(key=lambda o: (abs(o.brightness - brightness), before - o.day))
    return min(o.measured / o.forecast for o in past[:SIMILAR])


def hindsight(outcomes: Sequence[Outcome], today: date) -> Hindsight:
    """Judge the last days, each by what was known the evening before."""
    first = today - timedelta(days=JUDGED)
    kept = days = 0
    for outcome in outcomes:
        if not first <= outcome.day < today or outcome.forecast <= 0:
            continue
        # The evening before, that day itself was not over yet.
        known = outcome.day - timedelta(days=1)
        share = cautious_share(outcomes, known, outcome.brightness)
        if share is None:
            continue
        days += 1
        kept += outcome.measured >= share * outcome.forecast
    return Hindsight(kept / days if days >= MIN_JUDGED else None, days)
