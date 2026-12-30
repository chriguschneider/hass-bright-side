"""The light against a weather station: equal hours only (ADR-0010)."""

from __future__ import annotations

from datetime import UTC, datetime, timedelta

import pytest

from custom_components.bright_side.engine.station import KEEP, StationComparison

DAY = datetime(2026, 6, 21, tzinfo=UTC)
NEXT_DAY = DAY + timedelta(days=1)
STEP = timedelta(minutes=2)


def run(
    comparison: StationComparison,
    start: datetime,
    end: datetime,
    ghi: float | None,
) -> None:
    """Twin readings every two minutes in (start, end]."""
    now = start
    while now < end:
        now += STEP
        comparison.observe(now, ghi)


def hour(at: int) -> datetime:
    return DAY + timedelta(hours=at)


def test_full_hours_are_compared() -> None:
    comparison = StationComparison()
    comparison.observe(hour(10), 500)
    run(comparison, hour(10), hour(12), 500)
    # Hourly values name the end of their hour and arrive after it.
    comparison.report(hour(11) + timedelta(minutes=20), 400)
    comparison.report(hour(12) + timedelta(minutes=20), 400)

    difference = comparison.difference(DAY, NEXT_DAY)
    assert difference.hours == 2
    assert difference.share == pytest.approx(0.25)


def test_station_value_counts_for_the_hour_before() -> None:
    comparison = StationComparison()
    comparison.observe(hour(10), 600)
    run(comparison, hour(10), hour(11), 600)
    run(comparison, hour(11), hour(12), 200)
    # Reported during 11-12: the mean of 10-11, not of the hour it arrives in.
    comparison.report(hour(11) + timedelta(minutes=40), 600)

    difference = comparison.difference(DAY, NEXT_DAY)
    assert difference.hours == 1
    assert difference.share == pytest.approx(0)


def test_hour_with_invalid_light_is_left_out() -> None:
    comparison = StationComparison()
    comparison.observe(hour(10), 500)
    run(comparison, hour(10), hour(10) + timedelta(minutes=30), 500)
    comparison.observe(hour(10) + timedelta(minutes=32), None)
    run(comparison, hour(10) + timedelta(minutes=32), hour(12), 500)
    comparison.report(hour(11) + timedelta(minutes=5), 100)
    comparison.report(hour(12) + timedelta(minutes=5), 500)

    difference = comparison.difference(DAY, NEXT_DAY)
    assert difference.hours == 1
    assert difference.share == pytest.approx(0)


def test_hour_with_a_gap_is_left_out() -> None:
    comparison = StationComparison()
    comparison.observe(hour(10), 500)
    run(comparison, hour(10), hour(10) + timedelta(minutes=10), 500)
    # A restart: half an hour without readings.
    comparison.observe(hour(10) + timedelta(minutes=40), 500)
    run(comparison, hour(10) + timedelta(minutes=40), hour(11), 500)
    comparison.report(hour(11) + timedelta(minutes=5), 500)

    assert comparison.difference(DAY, NEXT_DAY).hours == 0
    assert comparison.difference(DAY, NEXT_DAY).share is None


def test_hour_without_station_value_is_left_out() -> None:
    comparison = StationComparison()
    comparison.observe(hour(10), 500)
    run(comparison, hour(10), hour(12), 500)
    comparison.report(hour(12) + timedelta(minutes=5), 250)

    difference = comparison.difference(DAY, NEXT_DAY)
    assert difference.hours == 1
    assert difference.share == pytest.approx(1)


def test_days_are_separate() -> None:
    comparison = StationComparison()
    start = DAY - timedelta(hours=1)
    comparison.observe(start, 300)
    run(comparison, start, hour(1), 300)
    comparison.report(DAY + timedelta(minutes=5), 200)
    comparison.report(hour(1) + timedelta(minutes=5), 300)

    yesterday = comparison.difference(DAY - timedelta(days=1), DAY)
    today = comparison.difference(DAY, NEXT_DAY)
    assert (yesterday.hours, yesterday.share) == (1, pytest.approx(0.5))
    assert (today.hours, today.share) == (1, pytest.approx(0))


def test_dark_station_gives_no_share() -> None:
    comparison = StationComparison()
    comparison.observe(hour(1), 0)
    run(comparison, hour(1), hour(2), 0)
    comparison.report(hour(2) + timedelta(minutes=5), 0)

    difference = comparison.difference(DAY, NEXT_DAY)
    assert (difference.hours, difference.share) == (1, None)


def test_survives_a_restart() -> None:
    comparison = StationComparison()
    comparison.observe(hour(10), 500)
    run(comparison, hour(10), hour(11), 500)
    comparison.report(hour(11) + timedelta(minutes=5), 400)

    restored = StationComparison()
    restored.restore(comparison.as_dict())
    assert restored.difference(DAY, NEXT_DAY) == comparison.difference(DAY, NEXT_DAY)
    # The last reading is not kept: the first after a restart covers nothing.
    restored.observe(hour(11) + timedelta(minutes=2), 500)
    assert restored.as_dict() == comparison.as_dict()


def test_old_hours_are_dropped() -> None:
    comparison = StationComparison()
    comparison.observe(hour(10), 500)
    run(comparison, hour(10), hour(11), 500)
    comparison.report(hour(11) + timedelta(minutes=5), 400)

    comparison.report(hour(11) + KEEP + timedelta(hours=1), 0)
    assert comparison.difference(DAY, NEXT_DAY).hours == 0
    assert len(comparison.as_dict()) == 1
