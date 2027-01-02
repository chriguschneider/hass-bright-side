"""Weather sources: radiation forecasts from outside the plant (ADR-0005).

A source returns global and diffuse radiation on a horizontal plane per
interval, already converted to (start, end). Everything after it (planes,
horizon, shading, correction by the measurement) is shared.

The engine never imports this package: a source may use the network, the
engine may not.
"""

from __future__ import annotations

from collections.abc import Callable, Sequence
from datetime import datetime
from typing import NamedTuple


class Interval(NamedTuple):
    """Radiation on a horizontal plane, averaged over [start, end)."""

    start: datetime
    end: datetime
    global_: float  # W/m²
    diffuse: float  # W/m²


class SourceError(Exception):
    """A source could not deliver a forecast.

    Messages never contain the request URL or coordinates (ADR-0006).
    """


class SourceUnavailable(SourceError):
    """The service did not answer, or answered with an HTTP error."""


class SourceRateLimited(SourceUnavailable):
    """The service asked to slow down (HTTP 429)."""


class SourceNotCovered(SourceError):
    """The place lies outside of the area of the weather model."""


class SourceFormatError(SourceError):
    """The answer does not look like it used to, or values are missing."""


def trim_end[T](
    rows: Sequence[T], missing: Callable[[T], bool], source: str
) -> Sequence[T]:
    """Drop the run of rows with a missing value at the very end (ADR-0006).

    Only shortens the forecast; a forecast with nothing left raises, so it
    never replaces the last one with nothing.
    """
    count = len(rows)
    while count and missing(rows[count - 1]):
        count -= 1
    if not count:
        raise SourceFormatError(f"{source} forecast contains no values")
    return rows[:count]
