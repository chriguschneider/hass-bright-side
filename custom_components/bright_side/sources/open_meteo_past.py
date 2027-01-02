"""What Open-Meteo forecast a day ahead in the past (ADR-0014).

A host of its own, asked only after an administrator agreed to that single run.
Request and rules are fixed by ADR-0014 and ADR-0006; the shape of the answer is
measured in docs/upstream.md, section "Open-Meteo, past forecasts".
"""

from __future__ import annotations

import json
from datetime import UTC, date, datetime, timedelta

import aiohttp

from ..const import SOURCE_METEOSWISS, SOURCE_OPEN_METEO
from . import (
    Interval,
    SourceError,
    SourceFormatError,
    SourceNotCovered,
    SourceUnavailable,
)
from .open_meteo import async_get, is_number, two_decimals

URL = "https://previous-runs-api.open-meteo.com/v1/forecast"
HOUR = timedelta(hours=1)
# The model behind each source; the two are never mixed.
MODELS = {SOURCE_METEOSWISS: "meteoswiss_icon_ch2", SOURCE_OPEN_METEO: "best_match"}
# Before this day the model has nothing anywhere, so nobody asks for it
# (docs/upstream.md). Where best_match begins depends on the place.
FIRST_DAY = {SOURCE_METEOSWISS: date(2025, 7, 4)}

_GLOBAL = "shortwave_radiation_previous_day1"
_DIFFUSE = "diffuse_radiation_previous_day1"
_UNITS = {"time": "unixtime", _GLOBAL: "W/m²", _DIFFUSE: "W/m²"}
_NOT_COVERED = "No data is available for this location"


def request_params(
    latitude: float, longitude: float, source: str, start: date, end: date
) -> dict[str, str]:
    """Exactly the parameters of ADR-0014, location rounded to about 1 km."""
    return {
        "latitude": two_decimals(latitude),
        "longitude": two_decimals(longitude),
        "hourly": f"{_GLOBAL},{_DIFFUSE}",
        "models": MODELS[source],
        "start_date": start.isoformat(),
        "end_date": end.isoformat(),
        "timezone": "UTC",
        "timeformat": "unixtime",
    }


async def async_fetch(
    session: aiohttp.ClientSession,
    latitude: float,
    longitude: float,
    source: str,
    start: date,
    end: date,
) -> list[Interval]:
    """Fetch and parse the forecasts for the days of UTC from start to end."""
    status, body = await async_get(
        session, URL, request_params(latitude, longitude, source, start, end)
    )
    if status >= 500:
        raise SourceUnavailable(f"Open-Meteo answered HTTP {status}")
    try:
        payload = json.loads(body)
    except ValueError:
        payload = None
    # Before the status: a place that is not covered comes with HTTP 400.
    if isinstance(payload, dict) and payload.get("reason") == _NOT_COVERED:
        raise SourceNotCovered("Open-Meteo has no data of this model for the place")
    if status != 200:
        # The `reason` of an error answer may echo the coordinates; leave it out.
        raise SourceError(f"Open-Meteo answered HTTP {status}")
    return parse(payload)


def parse(payload: object) -> list[Interval]:
    """Turn an answer into intervals, without the hours that have no value.

    A timestamp names the end of its hour (docs/upstream.md). Unlike in the
    regular forecast, a missing hour is a gap and no error: the archive begins
    somewhere, and the days around a gap are still good.
    """
    if not isinstance(payload, dict):
        raise SourceFormatError("Open-Meteo answered no JSON object")
    units, block = payload.get("hourly_units"), payload.get("hourly")
    if not isinstance(units, dict) or not isinstance(block, dict):
        raise SourceFormatError("Open-Meteo answer has no hourly block")
    for key, unit in _UNITS.items():
        if units.get(key) != unit:
            raise SourceFormatError(f"Open-Meteo unit of {key} is not {unit}")
    columns = [block.get(key) for key in _UNITS]
    if not all(isinstance(column, list) for column in columns):
        raise SourceFormatError("Open-Meteo answer lacks an hourly column")
    if len({len(column) for column in columns}) != 1:
        raise SourceFormatError("Open-Meteo columns differ in length")

    intervals: list[Interval] = []
    previous: int | None = None
    for stamp, *values in zip(*columns, strict=True):
        if not is_number(stamp) or not isinstance(stamp, int):
            raise SourceFormatError("Open-Meteo timestamp is not unix seconds")
        if previous is not None and stamp - previous != HOUR.total_seconds():
            raise SourceFormatError("Open-Meteo timestamps are not an hour apart")
        previous = stamp
        if None in values:
            continue
        end = datetime.fromtimestamp(stamp, UTC)
        if not all(is_number(value) and value >= 0 for value in values):
            raise SourceFormatError(
                f"Open-Meteo radiation invalid at {end:%Y-%m-%dT%H:%MZ}"
            )
        intervals.append(Interval(end - HOUR, end, *map(float, values)))
    return intervals
