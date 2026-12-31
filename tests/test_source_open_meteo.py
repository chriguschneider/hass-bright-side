"""ADR-0006: the Open-Meteo source, without network."""

from __future__ import annotations

import copy
import json
from contextlib import asynccontextmanager
from datetime import UTC, datetime, timedelta
from pathlib import Path

import aiohttp
import pytest

from custom_components.bright_side.sources import (
    Interval,
    SourceError,
    SourceFormatError,
    SourceRateLimited,
    SourceUnavailable,
)
from custom_components.bright_side.sources.open_meteo import (
    URL,
    async_fetch,
    parse,
    request_params,
)

FIXTURE = Path(__file__).parent / "fixtures" / "open_meteo_forecast.json"
# More digits than ADR-0006 lets leave Home Assistant.
LATITUDE, LONGITUDE = 51.477928, -0.001545


class FakeSession:
    """One canned answer, or one error, and a record of what was asked.

    Not aioresponses: it builds aiohttp's response object itself and breaks
    whenever that changes its signature.
    """

    def __init__(
        self,
        status: int = 200,
        body: bytes | str = b"",
        exception: Exception | None = None,
    ) -> None:
        self.status = status
        self.body = body.encode() if isinstance(body, str) else body
        self.exception = exception
        self.requests: list[tuple[str, dict]] = []

    @asynccontextmanager
    async def get(self, url: str, **kwargs):
        self.requests.append((url, kwargs))
        if self.exception is not None:
            raise self.exception
        yield self

    async def read(self) -> bytes:
        return self.body


def _payload() -> dict:
    return json.loads(FIXTURE.read_text(encoding="utf-8"))


def _assert_private(err: BaseException) -> None:
    text = str(err) + repr(err.__cause__) + repr(err.__context__)
    for secret in ("51.4", "0.00", "open-meteo.com", "latitude"):
        assert secret not in text


def test_fixture_parses_to_intervals_ending_at_the_timestamp() -> None:
    intervals = parse(_payload())

    assert len(intervals) == 12
    first = intervals[0]
    assert isinstance(first, Interval)
    assert first.end == datetime(2026, 6, 21, 4, 15, tzinfo=UTC)
    assert first.start == datetime(2026, 6, 21, 4, 0, tzinfo=UTC)
    assert intervals[-1] == Interval(
        datetime(2026, 6, 21, 6, 45, tzinfo=UTC),
        datetime(2026, 6, 21, 7, 0, tzinfo=UTC),
        215.0,
        73.0,
    )
    for before, after in zip(intervals, intervals[1:], strict=False):
        assert before.end == after.start
        assert after.end - after.start == timedelta(minutes=15)


def test_request_is_exactly_adr_0006() -> None:
    assert request_params(LATITUDE, LONGITUDE) == {
        "latitude": "51.48",
        "longitude": "0.00",
        "minutely_15": "shortwave_radiation,diffuse_radiation",
        "forecast_days": "4",
        "timezone": "UTC",
        "timeformat": "unixtime",
    }


def test_missing_values_at_the_end_only_shorten_the_forecast() -> None:
    payload = _payload()
    payload["minutely_15"]["shortwave_radiation"][-2:] = [None, None]
    payload["minutely_15"]["diffuse_radiation"][-1] = None

    intervals = parse(payload)

    assert len(intervals) == 10
    assert intervals[-1].end == datetime(2026, 6, 21, 6, 30, tzinfo=UTC)


@pytest.mark.parametrize("column", ["shortwave_radiation", "diffuse_radiation"])
def test_a_gap_raises_and_is_never_filled_with_zero(column: str) -> None:
    payload = _payload()
    payload["minutely_15"][column][5] = None

    with pytest.raises(SourceFormatError, match="missing"):
        parse(payload)


def test_only_missing_values_raise() -> None:
    payload = _payload()
    payload["minutely_15"]["shortwave_radiation"] = [None] * 12

    with pytest.raises(SourceFormatError, match="Open-Meteo forecast contains no"):
        parse(payload)


def _drop_block(p: dict) -> None:
    del p["minutely_15"]


def _rename_column(p: dict) -> None:
    p["minutely_15"]["ghi"] = p["minutely_15"].pop("shortwave_radiation")


def _change_unit(p: dict) -> None:
    p["minutely_15_units"]["shortwave_radiation"] = "kJ/m²"


def _iso_time(p: dict) -> None:
    p["minutely_15_units"]["time"] = "iso8601"


def _string_time(p: dict) -> None:
    p["minutely_15"]["time"][0] = "2026-06-21T04:15"


def _hourly_steps(p: dict) -> None:
    p["minutely_15"]["time"] = [1782015300 + 3600 * i for i in range(12)]


def _short_column(p: dict) -> None:
    p["minutely_15"]["diffuse_radiation"].pop(0)


def _negative(p: dict) -> None:
    p["minutely_15"]["shortwave_radiation"][3] = -5.0


def _text_value(p: dict) -> None:
    p["minutely_15"]["diffuse_radiation"][3] = "11"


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
        _hourly_steps,
        _short_column,
        _negative,
        _text_value,
        _error_body,
    ],
)
def test_a_changed_format_raises(change) -> None:
    payload = copy.deepcopy(_payload())
    change(payload)

    with pytest.raises(SourceFormatError):
        parse(payload)


def test_not_an_object_raises() -> None:
    with pytest.raises(SourceFormatError):
        parse([1, 2, 3])


async def test_fetch_sends_the_rounded_location_and_parses() -> None:
    session = FakeSession(body=FIXTURE.read_bytes())

    intervals = await async_fetch(session, LATITUDE, LONGITUDE)

    ((url, kwargs),) = session.requests
    assert url == "https://api.open-meteo.com/v1/forecast"
    assert kwargs["params"] == request_params(LATITUDE, LONGITUDE)
    assert kwargs["timeout"].total == 30
    assert intervals == parse(_payload())


@pytest.mark.parametrize(
    ("status", "error"),
    [(400, SourceUnavailable), (500, SourceUnavailable), (429, SourceRateLimited)],
)
async def test_http_error_raises_without_location(status: int, error) -> None:
    body = json.dumps(
        {"error": True, "reason": f"Latitude must be in range. Given: {LATITUDE}."}
    )
    with pytest.raises(error, match=str(status)) as caught:
        await async_fetch(FakeSession(status, body), LATITUDE, LONGITUDE)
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
        await async_fetch(FakeSession(exception=exception), LATITUDE, LONGITUDE)
    _assert_private(caught.value)


async def test_not_json_raises() -> None:
    session = FakeSession(body="<html>maintenance</html>")
    with pytest.raises(SourceFormatError):
        await async_fetch(session, LATITUDE, LONGITUDE)


def test_every_source_error_is_a_source_error() -> None:
    for error in (SourceUnavailable, SourceRateLimited, SourceFormatError):
        assert issubclass(error, SourceError)
