"""The next hours of the forecast follow the measurement, the later ones not."""

from __future__ import annotations

from datetime import timedelta
from math import radians, sin

import pytest

from custom_components.bright_side.engine.clearsky import (
    clear_sky_dni,
    clear_sky_ghi,
    max_dni,
)
from custom_components.bright_side.engine.light import light_from_horizontal, make_light
from custom_components.bright_side.engine.nowcast import Level, Nowcast, correct, weight

from .synthetic import LATITUDE, LONGITUDE, MORNING, NIGHT, NOON, sun

QUARTER = timedelta(minutes=15)
UPDATE = timedelta(minutes=5)


def clear(when):
    """The cloudless sky at ``when``, as light."""
    where = sun(when)
    dni = clear_sky_dni(where)
    beam = dni * sin(radians(where.elevation))
    return make_light(where, dni, clear_sky_ghi(where) - beam)


def overcast(start, hours):
    """Quarter hours of a forecast with nothing but grey sky."""
    out = []
    for n in range(hours * 4):
        begin = start + QUARTER * n
        ghi = 0.3 * clear_sky_ghi(sun(begin + QUARTER / 2))
        out.append((begin, begin + QUARTER, ghi, ghi))
    return out


def measured(nowcast: Nowcast, end, minutes: int, light=clear) -> None:
    """Updates every five minutes up to ``end``."""
    for n in range(minutes // 5, -1, -1):
        when = end - UPDATE * n
        nowcast.observe(when, sun(when), light(when) if light else None)


def run(intervals, level, now):
    return correct(intervals, level, now, LATITUDE, LONGITUDE)


def test_weight_halves_every_hour_and_ends_after_six() -> None:
    assert weight(0) == 1
    assert weight(-0.1) == 1
    assert weight(1) == pytest.approx(0.5)
    assert weight(3) == pytest.approx(0.125)
    assert weight(6) == pytest.approx(0.5**6)
    assert weight(6.01) == 0


def test_a_clear_sky_reads_as_one() -> None:
    nowcast = Nowcast()
    measured(nowcast, NOON, 30)
    level = nowcast.level(NOON, sun(NOON).elevation)
    assert level is not None
    assert (level.k, level.b) == pytest.approx((1.0, 1.0))


def test_an_impossible_beam_is_not_carried_on() -> None:
    """The limit on the solved beam lies far above a usual clear sky (#76)."""

    def at_the_limit(when):
        return make_light(sun(when), max_dni(sun(when)), 40)

    morning = NIGHT + timedelta(hours=5)
    assert 6 < sun(morning).elevation < 12
    nowcast = Nowcast()
    measured(nowcast, morning, 30, light=at_the_limit)
    level = nowcast.level(morning, sun(morning).elevation)
    assert max_dni(sun(morning)) > 1.3 * clear_sky_dni(sun(morning))
    assert level.b == pytest.approx(1.2)


def test_invalid_light_means_no_correction() -> None:
    nowcast = Nowcast()
    measured(nowcast, NOON, 60, light=None)
    assert nowcast.level(NOON, sun(NOON).elevation) is None


def test_fifteen_valid_minutes_are_needed() -> None:
    nowcast = Nowcast()
    measured(nowcast, NOON, 10)
    assert nowcast.level(NOON, sun(NOON).elevation) is None
    later = NOON + UPDATE
    nowcast.observe(later, sun(later), clear(later))
    assert nowcast.level(later, sun(later).elevation) is not None


def test_a_gap_counts_as_nothing() -> None:
    # A restart: one reading long after the last is no 15 valid minutes.
    nowcast = Nowcast()
    nowcast.observe(MORNING, sun(MORNING), clear(MORNING))
    nowcast.observe(NOON, sun(NOON), clear(NOON))
    assert nowcast.level(NOON, sun(NOON).elevation) is None


def test_light_older_than_an_hour_is_forgotten() -> None:
    nowcast = Nowcast()
    measured(nowcast, NOON, 30)
    measured(nowcast, NOON + timedelta(minutes=70), 35, light=None)
    later = NOON + timedelta(minutes=70)
    assert nowcast.level(later, sun(later).elevation) is None


def test_the_level_is_a_mean_over_time() -> None:
    def grey(when):
        return make_light(sun(when), 0.0, 0.3 * clear_sky_ghi(sun(when)))

    nowcast = Nowcast()
    measured(nowcast, NOON, 20, light=grey)
    measured(nowcast, NOON + timedelta(minutes=20), 15)
    level = nowcast.level(NOON + timedelta(minutes=20), sun(NOON).elevation)
    # 20 minutes without beam, then 20 under the clear sky.
    assert level.b == pytest.approx(0.5, abs=0.01)


def test_low_sun_means_no_correction() -> None:
    evening = NIGHT + timedelta(hours=19, minutes=30)
    assert 0 < sun(evening).elevation < 6
    nowcast = Nowcast()
    measured(nowcast, evening, 60)
    assert nowcast.level(evening, sun(evening).elevation) is None


def test_overcast_forecast_under_a_clear_sky() -> None:
    now = MORNING
    intervals = overcast(now, 10)
    out = run(intervals, Level(k=1.0, b=1.0), now)

    # The first quarter hour is almost the measured clear sky.
    start, _end, ghi, dhi = out[0]
    where = sun(start + QUARTER / 2)
    assert ghi > 0.9 * clear_sky_ghi(where)
    assert light_from_horizontal(where, ghi, dhi).dni > 0.85 * clear_sky_dni(where)
    # One hour ahead halfway, the source's sky after the fade.
    hour = out[4]
    middle = hour[0] + QUARTER / 2
    share = weight((middle - now) / timedelta(hours=1))
    assert share == pytest.approx(0.5 ** (67.5 / 60))
    expected = 0.3 + share * (1 - 0.3)
    assert hour[2] == pytest.approx(expected * clear_sky_ghi(sun(middle)))
    for before, after in zip(intervals[25:], out[25:], strict=True):
        assert after == before


def test_beam_is_capped_and_diffuse_is_the_rest() -> None:
    now = MORNING
    level = Level(k=0.5, b=1.0)  # more beam than global: impossible
    [(start, _end, ghi, dhi)] = run(overcast(now, 1)[:1], level, now)
    where = sun(start + QUARTER / 2)
    beam = clear_sky_dni(where) * sin(radians(where.elevation))
    assert ghi < beam
    assert dhi == pytest.approx(0)


def test_past_intervals_are_untouched() -> None:
    now = MORNING
    past = overcast(now - timedelta(hours=1), 1)
    assert run(past, Level(1.0, 1.0), now) == past


def test_a_matching_forecast_stays() -> None:
    now = MORNING
    intervals = overcast(now, 2)
    level = Level(k=0.3, b=0.0)
    for before, after in zip(intervals, run(intervals, level, now), strict=True):
        assert after[2] == pytest.approx(before[2])
        assert after[3] == pytest.approx(before[3])
