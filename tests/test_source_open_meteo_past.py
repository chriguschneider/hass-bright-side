"""ADR-0014: the past forecasts of Open-Meteo, without network."""

from __future__ import annotations

import json
from datetime import UTC, date, datetime, timedelta
from pathlib import Path
from typing import Any

import aiohttp
import pytest

from custom_components.bright_side.const import SOURCE_METEOSWISS, SOURCE_OPEN_METEO
from custom_components.bright_side.sources import (
    Interval,
    SourceError,
    SourceFormatError,
    SourceNotCovered,
    SourceRateLimited,
    SourceUnavailable,
)
from custom_components.bright_side.sources.open_meteo_past import (
    URL,
    async_fetch,
    parse,
    request_params,
)

from .test_source_open_meteo import (
    LATITUDE,
    LONGITUDE,
    FakeSession,
    _assert_private,
)

FIXTURE = Path(__file__).parent / "fixtures" / "open_meteo_past.json"
GLOBAL = "shortwave_radiation_previous_day1"
DIFFUSE = "diffuse_radiation_previous_day1"
FIRST, LAST = date(2026, 6, 1), date(2026, 6, 30)
# Word for word what Open-Meteo answers, with HTTP 400 (docs/upstream.md).
NOT_COVERED = '{"error":true,"reason":"No data is available for this location"}'


def _payload() -> dict[str, Any]:
    return json.loads(FIXTURE.read_text(encoding="utf-8"))


async def _fetch(session: FakeSession) -> list[Interval]:
    return await async_fetch(
        session, LATITUDE, LONGITUDE, SOURCE_OPEN_METEO, FIRST, LAST
    )


def _at(day: int, hour: int) -> datetime:
    return datetime(2026, 6, day, hour, tzinfo=UTC)


def test_an_hour_ends_at_its_timestamp() -> None:
    intervals = parse(_payload())

    assert len(intervals) == 48
    # The first timestamp is midnight: the hour belongs to the day before.
    assert intervals[0] == Interval(_at(19, 23), _at(20, 0), 0.0, 0.0)
    assert intervals[11] == Interval(_at(20, 10), _at(20, 11), 468.0, 198.0)
    assert {i.end - i.start for i in intervals} == {timedelta(hours=1)}


@pytest.mark.parametrize("column", [GLOBAL, DIFFUSE])
def test_a_missing_hour_is_a_gap_and_never_zero(column: str) -> None:
    payload = _payload()
    payload["hourly"][column][11] = None

    intervals = parse(payload)

    assert len(intervals) == 47
    assert _at(20, 11) not in [i.end for i in intervals]


def test_before_the_archive_begins_there_is_nothing() -> None:
    payload = _payload()
    payload["hourly"][GLOBAL] = payload["hourly"][DIFFUSE] = [None] * 48

    assert parse(payload) == []


@pytest.mark.parametrize(
    ("source", "model"),
    [(SOURCE_METEOSWISS, "meteoswiss_icon_ch2"), (SOURCE_OPEN_METEO, "best_match")],
)
def test_request_is_exactly_adr_0014(source: str, model: str) -> None:
    assert request_params(LATITUDE, LONGITUDE, source, FIRST, LAST) == {
        "latitude": "51.48",
        "longitude": "0.00",
        "hourly": "shortwave_radiation_previous_day1,diffuse_radiation_previous_day1",
        "models": model,
        "start_date": "2026-06-01",
        "end_date": "2026-06-30",
        "timezone": "UTC",
        "timeformat": "unixtime",
    }


async def test_fetch_sends_the_rounded_location_and_parses() -> None:
    session = FakeSession(body=FIXTURE.read_bytes())

    intervals = await _fetch(session)

    ((url, kwargs),) = session.requests
    assert url == "https://previous-runs-api.open-meteo.com/v1/forecast"
    assert set(kwargs) == {"params", "timeout"}
    assert kwargs["params"] == request_params(
        LATITUDE, LONGITUDE, SOURCE_OPEN_METEO, FIRST, LAST
    )
    assert kwargs["timeout"].total == 30
    assert intervals == parse(_payload())


def _drop_block(p: dict) -> None:
    del p["hourly"]


def _rename_column(p: dict) -> None:
    p["hourly"]["ghi"] = p["hourly"].pop(GLOBAL)


def _change_unit(p: dict) -> None:
    p["hourly_units"][GLOBAL] = "kJ/m²"


def _iso_time(p: dict) -> None:
    p["hourly_units"]["time"] = "iso8601"


def _string_time(p: dict) -> None:
    p["hourly"]["time"][0] = "2026-06-20T00:00"


def _missing_row(p: dict) -> None:
    for column in p["hourly"].values():
        del column[5]


def _short_column(p: dict) -> None:
    p["hourly"][DIFFUSE].pop()


def _negative(p: dict) -> None:
    p["hourly"][GLOBAL][3] = -5.0


def _text_value(p: dict) -> None:
    p["hourly"][DIFFUSE][3] = "11"


def _error_body(p: dict) -> None:
    p.clear()
    p.update({"error": True, "reason": "Cannot initialize"})


@pytest.mark.parametrize(
    "change",
    [
        _drop_block,
        _rename_column,
        _change_unit,
        _iso_time,
        _string_time,
        _missing_row,
        _short_column,
        _negative,
        _text_value,
        _error_body,
    ],
)
def test_a_changed_format_raises(change) -> None:
    payload = _payload()
    change(payload)

    with pytest.raises(SourceFormatError):
        parse(payload)


@pytest.mark.parametrize("body", ["<html>maintenance</html>", "[1, 2]", '{"hourly": '])
async def test_broken_json_raises(body: str) -> None:
    with pytest.raises(SourceFormatError):
        await _fetch(FakeSession(body=body))


@pytest.mark.parametrize("status", [200, 400])
async def test_a_place_outside_of_the_model(status: int) -> None:
    with pytest.raises(SourceNotCovered) as caught:
        await _fetch(FakeSession(status, NOT_COVERED))
    _assert_private(caught.value)


@pytest.mark.parametrize(
    ("status", "error"),
    [(400, SourceError), (429, SourceRateLimited), (503, SourceUnavailable)],
)
async def test_http_error_raises_without_location(status: int, error) -> None:
    body = json.dumps({"error": True, "reason": f"Out of range. Given: {LATITUDE}."})
    with pytest.raises(error, match=str(status)) as caught:
        await _fetch(FakeSession(status, body))
    assert type(caught.value) is error
    _assert_private(caught.value)


@pytest.mark.parametrize(
    "exception",
    [
        aiohttp.ClientConnectionError(f"Cannot connect to {URL}?latitude=51.48"),
        TimeoutError(),
    ],
)
async def test_no_answer_raises_without_location(exception) -> None:
    with pytest.raises(SourceUnavailable) as caught:
        await _fetch(FakeSession(exception=exception))
    _assert_private(caught.value)
