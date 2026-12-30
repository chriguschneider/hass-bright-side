"""Open-Meteo forecast of global and diffuse radiation (ADR-0006).

Request, rounding and failure rules are fixed by ADR-0006; the shape of the
answer is measured in docs/upstream.md, section Open-Meteo.
"""

from __future__ import annotations

import json
from datetime import UTC, datetime, timedelta
from math import isfinite

import aiohttp

from . import Interval, SourceFormatError, SourceRateLimited, SourceUnavailable

URL = "https://api.open-meteo.com/v1/forecast"
TIMEOUT = 30  # seconds, ADR-0006
STEP = timedelta(minutes=15)
# Required next to the data by the licence, CC BY 4.0 (ADR-0006).
ATTRIBUTION = "Weather data by Open-Meteo.com"

_GLOBAL = "shortwave_radiation"
_DIFFUSE = "diffuse_radiation"
_UNIT = "W/m²"


def request_params(latitude: float, longitude: float) -> dict[str, str]:
    """Exactly the parameters of ADR-0006, location rounded to about 1 km."""
    return {
        "latitude": _two_decimals(latitude),
        "longitude": _two_decimals(longitude),
        "minutely_15": f"{_GLOBAL},{_DIFFUSE}",
        "forecast_days": "4",
        "timezone": "UTC",
        "timeformat": "unixtime",
    }


async def async_fetch(
    session: aiohttp.ClientSession, latitude: float, longitude: float
) -> list[Interval]:
    """Fetch and parse the forecast for the next four days.

    Network errors are raised outside the `except` block: chained, even with
    `from None`, the aiohttp exception stays on `__context__` and carries the
    URL, and with it the location.
    """
    failure: str | None = None
    try:
        async with session.get(
            URL,
            params=request_params(latitude, longitude),
            timeout=aiohttp.ClientTimeout(total=TIMEOUT),
        ) as response:
            status = response.status
            body = await response.read()
    except TimeoutError:
        failure = f"Open-Meteo did not answer within {TIMEOUT} seconds"
    except aiohttp.ClientError as err:
        failure = f"Open-Meteo could not be reached ({type(err).__name__})"
    if failure is not None:
        raise SourceUnavailable(failure)
    if status == 429:
        raise SourceRateLimited("Open-Meteo answered HTTP 429 (rate limit)")
    if status != 200:
        # The `reason` of an error answer may echo the coordinates; leave it out.
        raise SourceUnavailable(f"Open-Meteo answered HTTP {status}")
    try:
        payload = json.loads(body)
    except ValueError:
        raise SourceFormatError(
            "Open-Meteo answered something that is not JSON"
        ) from None
    return parse(payload)


def parse(payload: object) -> list[Interval]:
    """Turn an Open-Meteo answer into intervals.

    A timestamp names the end of its 15 minutes (docs/upstream.md). A missing
    value raises; only a run of them at the very end shortens the forecast.
    """
    if not isinstance(payload, dict):
        raise SourceFormatError("Open-Meteo answer is not an object")
    if payload.get("error"):
        raise SourceFormatError("Open-Meteo answer reports an error")
    units = payload.get("minutely_15_units")
    block = payload.get("minutely_15")
    if not isinstance(units, dict) or not isinstance(block, dict):
        raise SourceFormatError("Open-Meteo answer has no minutely_15 block")
    expected = {"time": "unixtime", _GLOBAL: _UNIT, _DIFFUSE: _UNIT}
    for key, unit in expected.items():
        if units.get(key) != unit:
            raise SourceFormatError(f"Open-Meteo unit of {key} is not {unit}")

    times, ghi, dhi = (block.get(key) for key in ("time", _GLOBAL, _DIFFUSE))
    if not all(isinstance(column, list) for column in (times, ghi, dhi)):
        raise SourceFormatError("Open-Meteo answer lacks a minutely_15 column")
    if not len(times) == len(ghi) == len(dhi):
        raise SourceFormatError("Open-Meteo columns differ in length")

    count = len(times)
    while count and (ghi[count - 1] is None or dhi[count - 1] is None):
        count -= 1
    if not count:
        raise SourceFormatError("Open-Meteo answer contains no values")

    intervals: list[Interval] = []
    previous: int | None = None
    for stamp, global_, diffuse in zip(
        times[:count], ghi[:count], dhi[:count], strict=True
    ):
        if not _is_number(stamp) or not isinstance(stamp, int):
            raise SourceFormatError("Open-Meteo timestamp is not unix seconds")
        if previous is not None and stamp - previous != STEP.total_seconds():
            raise SourceFormatError("Open-Meteo timestamps are not 15 minutes apart")
        previous = stamp
        end = datetime.fromtimestamp(stamp, UTC)
        for name, value in ((_GLOBAL, global_), (_DIFFUSE, diffuse)):
            if value is None:
                raise SourceFormatError(
                    f"Open-Meteo {name} missing at {end:%Y-%m-%dT%H:%MZ}"
                )
            if not _is_number(value) or value < 0:
                raise SourceFormatError(
                    f"Open-Meteo {name} invalid at {end:%Y-%m-%dT%H:%MZ}"
                )
        intervals.append(Interval(end - STEP, end, float(global_), float(diffuse)))
    return intervals


def _two_decimals(degrees: float) -> str:
    # Adding 0.0 turns -0.0 into 0.0, so a place next to a meridian sends "0.00".
    return f"{round(degrees, 2) + 0.0:.2f}"


def _is_number(value: object) -> bool:
    return (
        isinstance(value, int | float)
        and not isinstance(value, bool)
        and isfinite(value)
    )
