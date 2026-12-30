"""The cautious value learns from days with a similar forecast."""

from __future__ import annotations

from datetime import date, timedelta

import pytest

from custom_components.bright_side.engine.caution import (
    LOOK_BACK,
    MIN_DAYS,
    MIN_JUDGED,
    SIMILAR,
    Outcome,
    cautious_share,
    hindsight,
)
from custom_components.bright_side.engine.clearsky import clear_sky_day

from .synthetic import LATITUDE, LONGITUDE

TODAY = date(2026, 9, 1)
CLEAR, UNSETTLED = 0.9, 0.5


def day(ago: int, brightness: float, ratio: float) -> Outcome:
    """A day that brought ``ratio`` of a forecast of 10 kWh."""
    return Outcome(TODAY - timedelta(days=ago), brightness, 10000, 10000 * ratio)


def mixed(days: int = 40) -> list[Outcome]:
    """Clear days bring what was promised, unsettled ones sometimes half."""
    out = []
    for ago in range(days, 0, -1):
        if ago % 2:
            out.append(day(ago, CLEAR, 0.95))
        else:
            out.append(day(ago, UNSETTLED, 0.5 if ago % 8 == 0 else 1.1))
    return out


def test_an_unsettled_forecast_is_trusted_less_than_a_clear_one() -> None:
    assert cautious_share(mixed(), TODAY, CLEAR) == pytest.approx(0.95)
    assert cautious_share(mixed(), TODAY, UNSETTLED) == pytest.approx(0.5)


def test_unknown_with_too_few_days() -> None:
    days = [day(ago, CLEAR, 1.0) for ago in range(1, MIN_DAYS)]
    assert cautious_share(days, TODAY, CLEAR) is None
    days.append(day(MIN_DAYS, CLEAR, 1.0))
    assert cautious_share(days, TODAY, CLEAR) == 1.0


def test_only_the_days_before_count_and_not_the_old_ones() -> None:
    days = [day(ago, CLEAR, 1.0) for ago in range(1, MIN_DAYS + 1)]
    outside = [day(0, CLEAR, 0.1), day(LOOK_BACK + 1, CLEAR, 0.1)]
    assert cautious_share([*outside, *days], TODAY, CLEAR) == 1.0


def test_a_day_without_a_forecast_yield_says_nothing() -> None:
    days = [day(ago, CLEAR, 1.0) for ago in range(1, MIN_DAYS + 1)]
    days[0] = Outcome(TODAY - timedelta(days=1), CLEAR, 0, 500)
    assert cautious_share(days, TODAY, CLEAR) is None


def test_hindsight_uses_only_what_was_known_the_evening_before() -> None:
    # Always as promised, until yesterday brought half.
    days = [day(ago, CLEAR, 1.0) for ago in range(MIN_DAYS + 15, 1, -1)]
    days.append(day(1, CLEAR, 0.5))
    result = hindsight(days, TODAY)
    # The first twenty days and the one still running that evening teach only.
    assert result.days == 14
    assert result.reached == pytest.approx(13 / 14)
    # The bad day is a lesson for the next one.
    assert cautious_share(days, TODAY, CLEAR) == 0.5


def test_hindsight_is_unknown_until_enough_days_are_judged() -> None:
    days = [day(ago, CLEAR, 1.0) for ago in range(MIN_DAYS + MIN_JUDGED, 0, -1)]
    assert hindsight(days, TODAY).reached is None
    days.insert(0, day(MIN_DAYS + MIN_JUDGED + 1, CLEAR, 1.0))
    assert hindsight(days, TODAY).reached == 1.0


def test_the_order_of_the_days_does_not_matter() -> None:
    days = mixed()
    assert len(days) > SIMILAR
    backwards = days[::-1]
    for brightness in (CLEAR, 0.7, UNSETTLED):
        assert cautious_share(days, TODAY, brightness) == cautious_share(
            backwards, TODAY, brightness
        )


def test_a_clear_summer_day_has_more_light_than_a_winter_day() -> None:
    summer = clear_sky_day(date(2026, 6, 21), LATITUDE, LONGITUDE)
    winter = clear_sky_day(date(2026, 12, 21), LATITUDE, LONGITUDE)
    assert 7000 < summer < 9500
    assert winter < summer / 5
