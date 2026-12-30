"""MeteoSwiss forecast, read through its integration (ADR-0007).

No request of our own: Home Assistant hands over the hourly forecast of a
weather entity of the MeteoSwiss integration. The shape of an entry is in
docs/upstream.md, section MeteoSwiss.
"""

from __future__ import annotations

from datetime import datetime, timedelta
from math import isfinite
from typing import Any

from homeassistant.core import HomeAssistant
from homeassistant.exceptions import HomeAssistantError

from . import Interval, SourceFormatError, SourceUnavailable

# The integration this source reads; the entity selector is filtered to it.
INTEGRATION = "meteoswiss_weather"
HOUR = timedelta(hours=1)
ATTRIBUTION = "Source: MeteoSwiss"

_GLOBAL = "radiation"
_DIFFUSE = "diffuse_radiation"
_UPDATE = (
    "update the MeteoSwiss integration to a version with diffuse radiation "
    "and turn on its hourly forecast"
)


async def async_fetch(hass: HomeAssistant, entity_id: str) -> list[Interval]:
    """Ask Home Assistant for the hourly forecast of the entity and parse it.

    ``weather.get_forecasts`` returns data and changes nothing; it is the one
    service ADR-0002 allows (ADR-0007). Messages leave out the entity, which
    may name a place.
    """
    failure: str | None = None
    try:
        response = await hass.services.async_call(
            "weather",
            "get_forecasts",
            {"entity_id": entity_id, "type": "hourly"},
            blocking=True,
            return_response=True,
        )
    except HomeAssistantError as err:
        failure = f"MeteoSwiss weather entity gave no forecast ({type(err).__name__})"
    if failure is not None:
        raise SourceUnavailable(failure)
    answer = (response or {}).get(entity_id)
    if not isinstance(answer, dict):
        # Not there (yet), for example while Home Assistant starts.
        raise SourceUnavailable("MeteoSwiss weather entity is not available")
    return parse(answer.get("forecast"))


def parse(entries: object) -> list[Interval]:
    """Turn the hourly entries into intervals that end at ``datetime``.

    Values are means of the hour before ``datetime`` (docs/upstream.md). A
    missing value raises; only a run of them at the very end shortens the
    forecast.
    """
    if not isinstance(entries, list) or not entries:
        raise SourceFormatError(f"MeteoSwiss forecast has no hourly entries: {_UPDATE}")
    if not all(isinstance(entry, dict) for entry in entries):
        raise SourceFormatError("MeteoSwiss forecast entry is not an object")
    if not any(entry.get(_DIFFUSE) is not None for entry in entries):
        raise SourceFormatError(f"MeteoSwiss forecast has no {_DIFFUSE}: {_UPDATE}")

    count = len(entries)
    while count and (
        entries[count - 1].get(_GLOBAL) is None
        or entries[count - 1].get(_DIFFUSE) is None
    ):
        count -= 1

    intervals: list[Interval] = []
    previous: datetime | None = None
    for entry in entries[:count]:
        end = _end(entry.get("datetime"))
        if previous is not None and end - previous != HOUR:
            raise SourceFormatError("MeteoSwiss forecast entries are not hourly")
        previous = end
        values = [_value(entry, name, end) for name in (_GLOBAL, _DIFFUSE)]
        intervals.append(Interval(end - HOUR, end, *values))
    return intervals


def _end(value: object) -> datetime:
    if isinstance(value, str):
        try:
            value = datetime.fromisoformat(value)
        except ValueError:
            value = None
    if not isinstance(value, datetime) or value.tzinfo is None:
        raise SourceFormatError("MeteoSwiss forecast datetime is not a time with zone")
    return value


def _value(entry: dict[str, Any], name: str, end: datetime) -> float:
    value = entry.get(name)
    if value is None:
        raise SourceFormatError(f"MeteoSwiss {name} missing at {end.isoformat()}")
    if (
        not isinstance(value, int | float)
        or isinstance(value, bool)
        or not isfinite(value)
        or value < 0
    ):
        raise SourceFormatError(f"MeteoSwiss {name} invalid at {end.isoformat()}")
    return float(value)
