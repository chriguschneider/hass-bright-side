"""Sun, horizon, geometry, clear sky and the shading demand."""

from __future__ import annotations

from datetime import UTC, datetime, timedelta

import pytest
from astral import Observer
from astral.sun import azimuth, elevation

from custom_components.bright_side.engine.clearsky import (
    clear_sky_dni,
    clear_sky_ghi,
    max_dni,
)
from custom_components.bright_side.engine.demand import shading_demand
from custom_components.bright_side.engine.geometry import (
    beam_on_plane,
    cos_incidence,
    sky_view,
)
from custom_components.bright_side.engine.horizon import HorizonError, parse_horizon
from custom_components.bright_side.engine.sun import Sun, sun_position


@pytest.mark.parametrize(
    ("latitude", "longitude"), [(51.4779, 0.0), (-33.86, 151.2), (64.15, -21.9)]
)
def test_sun_agrees_with_astral(latitude: float, longitude: float) -> None:
    """Independent check against the library Home Assistant uses."""
    observer = Observer(latitude, longitude)
    for step in range(0, 365 * 24, 101):
        when = datetime(2026, 1, 1, tzinfo=UTC) + timedelta(hours=step)
        sun = sun_position(when, latitude, longitude)
        high = elevation(observer, when, with_refraction=False)
        assert sun.elevation == pytest.approx(high, abs=0.1)
        if 0 < high < 80:
            apart = (sun.azimuth - azimuth(observer, when) + 180) % 360 - 180
            assert abs(apart) < 0.3


def test_horizon_interpolates_and_skips_comments() -> None:
    horizon = parse_horizon("# my view\n0\t10\n90 20  # tree\n180;0\n360,10\n")
    assert horizon.elevation(45) == pytest.approx(15)
    assert horizon.elevation(90) == pytest.approx(20)
    assert horizon.elevation(270) == pytest.approx(5)
    assert horizon.elevation(360) == pytest.approx(10)


def test_horizon_closes_the_circle() -> None:
    horizon = parse_horizon("90 10\n270 20")
    assert horizon.elevation(0) == pytest.approx(15)
    assert horizon.elevation(359.99) == pytest.approx(15, abs=0.01)
    # Starting at 0 without an end point repeats the start.
    assert parse_horizon("0 8\n180 0").elevation(270) == pytest.approx(4)


@pytest.mark.parametrize("text", [None, "", "# nothing\n\n"])
def test_empty_horizon_is_flat(text: str | None) -> None:
    assert parse_horizon(text).elevation(123) == 0


@pytest.mark.parametrize(
    "text", ["90", "a b", "0 5\n0 6", "90 5\n80 5", "0 91", "-5 3", "0 1 2", "nan 5"]
)
def test_bad_horizon_names_the_line(text: str) -> None:
    with pytest.raises(HorizonError, match="line "):
        parse_horizon(text)


def test_incidence() -> None:
    south_low = Sun(azimuth=180, elevation=30)
    assert cos_incidence(south_low, 180, 60) == pytest.approx(1)
    assert cos_incidence(south_low, 180, 0) == pytest.approx(0.5)
    assert cos_incidence(south_low, 0, 90) == 0
    assert cos_incidence(Sun(180, -1), 180, 90) == 0


def test_beam_ignores_the_sky() -> None:
    """The north wall reads zero at noon, however bright the sky."""
    noon = Sun(180, 40)
    assert beam_on_plane(800, noon, 0, 90) == 0
    assert beam_on_plane(800, noon, 180, 90) == pytest.approx(612.8, abs=0.1)


def test_sky_view() -> None:
    assert sky_view(0) == 1
    assert sky_view(90) == pytest.approx(0.5)


def test_clear_sky_is_plausible() -> None:
    assert clear_sky_dni(Sun(180, 90)) == pytest.approx(959, abs=1)
    assert clear_sky_dni(Sun(180, 10)) < clear_sky_dni(Sun(180, 30))
    assert clear_sky_dni(Sun(180, 0.5)) == 0
    assert clear_sky_ghi(Sun(180, 0.5)) == 0
    assert 900 < clear_sky_ghi(Sun(180, 60)) < 1000
    assert max_dni(Sun(180, 0.5)) == 0


@pytest.mark.parametrize(
    ("elevation", "clear", "brightest"),
    [
        (5.5, 372, 568),
        (9.5, 523, 773),
        (15, 713, 941),
        (28, 860, 1038),
        (47.5, 934, 1070),
        (62.5, 927, 1049),
    ],
)
def test_clear_sky_matches_the_stations(
    elevation: float, clear: float, brightest: float
) -> None:
    """Measured direct light, upper quartile and maximum (docs/validation.md)."""
    where = Sun(180, elevation)
    assert clear_sky_dni(where) == pytest.approx(clear, rel=0.1)
    assert max_dni(where) == pytest.approx(brightest, rel=0.1)


@pytest.mark.parametrize(
    ("value", "previous", "expected"),
    [
        (199, False, False),
        (200, False, True),
        (151, True, True),
        (149, True, False),
        (None, True, True),
        (None, False, False),
        (0, True, False),
    ],
)
def test_shading_demand(value: float | None, previous: bool, expected: bool) -> None:
    assert shading_demand(value, 200, previous) is expected
