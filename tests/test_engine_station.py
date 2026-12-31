"""The light against a weather station: equal time only (ADR-0010)."""

from __future__ import annotations

from datetime import UTC, datetime, timedelta

import pytest

from custom_components.bright_side.engine.station import (
    BUCKET,
    KEEP,
    StationComparison,
)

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
    saved = comparison.as_dict()
    assert len(saved["hours"]) == 1
    assert saved["buckets"] == {}


def changing(moment: datetime) -> float:
    """Light that swings strongly within every hour."""
    return 800 if moment.minute < 20 else 100 if moment.minute < 40 else 450


def run_changing(comparison: StationComparison, start: datetime, end: datetime) -> None:
    """Twin readings every two minutes in (start, end] of the changing light.

    A reading covers the two minutes before it, so it carries their light.
    """
    now = start
    while now < end:
        comparison.observe(now + STEP, changing(now))
        now += STEP


def ten_minute_means(start: datetime, end: datetime) -> list[tuple[datetime, float]]:
    """The station's means, each named by the end of its ten minutes."""
    means = []
    now = start + BUCKET
    while now <= end:
        means.append((now, changing(now - BUCKET)))
        now += BUCKET
    return means


def test_ten_minute_means_late_by_13_minutes() -> None:
    comparison = StationComparison()
    comparison.observe(hour(9), 0)
    run_changing(comparison, hour(9), hour(12) + timedelta(minutes=13))
    # Every mean arrives 13 minutes after its ten minutes and is filed under
    # the time it was measured, not the time it arrived.
    for end, value in ten_minute_means(hour(9), hour(12)):
        comparison.measured(end, value)

    difference = comparison.difference(DAY, NEXT_DAY)
    assert difference.share == pytest.approx(0)
    assert difference.hours == pytest.approx(3)


def test_day_that_is_not_over_yet() -> None:
    comparison = StationComparison()
    comparison.observe(hour(9), 0)
    run_changing(comparison, hour(9), hour(10) + timedelta(minutes=33))
    for end, value in ten_minute_means(hour(9), hour(10) + timedelta(minutes=20)):
        comparison.measured(end, value)

    difference = comparison.difference(DAY, NEXT_DAY)
    assert difference.share == pytest.approx(0)
    assert difference.hours == pytest.approx(80 / 60)


def test_same_measurement_time_again_changes_nothing() -> None:
    comparison = StationComparison()
    comparison.observe(hour(9), 0)
    run_changing(comparison, hour(9), hour(10))
    for end, value in ten_minute_means(hour(9), hour(10)):
        comparison.measured(end, value)
    before = comparison.as_dict()

    comparison.measured(hour(10), 9999)
    comparison.measured(hour(9) + BUCKET, 9999)
    assert comparison.as_dict() == before


def test_one_missing_ten_minutes_leaves_out_only_those() -> None:
    comparison = StationComparison()
    comparison.observe(hour(9), 0)
    run_changing(comparison, hour(9), hour(11))
    for end, value in ten_minute_means(hour(9), hour(11)):
        if end != hour(10) + timedelta(minutes=30):
            comparison.measured(end, value)

    difference = comparison.difference(DAY, NEXT_DAY)
    assert difference.share == pytest.approx(0)
    assert difference.hours == pytest.approx(110 / 60)


def test_gap_of_the_twin_leaves_out_only_its_ten_minutes() -> None:
    comparison = StationComparison()
    comparison.observe(hour(9), 0)
    run_changing(comparison, hour(9), hour(9) + timedelta(minutes=30))
    comparison.observe(hour(9) + timedelta(minutes=32), None)
    run_changing(comparison, hour(9) + timedelta(minutes=32), hour(10))
    for end, value in ten_minute_means(hour(9), hour(10)):
        comparison.measured(end, value)

    difference = comparison.difference(DAY, NEXT_DAY)
    assert difference.share == pytest.approx(0)
    assert difference.hours == pytest.approx(50 / 60)


def test_live_station_every_minute() -> None:
    comparison = StationComparison()
    comparison.observe(hour(9), 0)
    run_changing(comparison, hour(9), hour(11))
    # A live reading covers the minute before it; the first only marks the start.
    now = hour(9)
    comparison.live(now, 0)
    while now < hour(11):
        comparison.live(now + timedelta(minutes=1), changing(now))
        now += timedelta(minutes=1)

    difference = comparison.difference(DAY, NEXT_DAY)
    assert difference.share == pytest.approx(0)
    assert difference.hours == pytest.approx(2)


def test_live_station_after_a_long_pause() -> None:
    comparison = StationComparison()
    comparison.observe(hour(9), 500)
    run(comparison, hour(9), hour(10), 500)
    comparison.live(hour(9), 500)
    comparison.live(hour(9) + timedelta(minutes=10), 500)
    # Silent for 50 minutes: that value does not cover the pause.
    comparison.live(hour(10), 400)

    difference = comparison.difference(DAY, NEXT_DAY)
    assert difference.hours == pytest.approx(10 / 60)
    assert difference.share == pytest.approx(0)


def test_ten_minute_data_survives_a_restart() -> None:
    comparison = StationComparison()
    comparison.observe(hour(9), 0)
    run_changing(comparison, hour(9), hour(10))
    for end, value in ten_minute_means(hour(9), hour(10)):
        comparison.measured(end, value)

    restored = StationComparison()
    restored.restore(comparison.as_dict())
    assert restored.difference(DAY, NEXT_DAY) == comparison.difference(DAY, NEXT_DAY)
    # The last measurement time is kept: filing it again changes nothing.
    restored.measured(hour(10), 9999)
    assert restored.as_dict() == comparison.as_dict()


def test_hours_in_the_old_form_are_dropped() -> None:
    restored = StationComparison()
    restored.restore({hour(10).isoformat(): [3600.0, 1_800_000.0, 400.0]})
    assert restored.difference(DAY, NEXT_DAY).hours == 0
