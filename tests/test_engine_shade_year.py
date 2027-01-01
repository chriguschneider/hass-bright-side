"""The share of a year's direct sun that shade keeps from a panel."""

from __future__ import annotations

from dataclasses import replace
from datetime import UTC, datetime

import pytest

from custom_components.bright_side.engine.horizon import parse_horizon
from custom_components.bright_side.engine.plant import Surface
from custom_components.bright_side.engine.shade_year import ShadeYear, shade_years
from custom_components.bright_side.engine.shading import (
    BIN_AZIMUTH,
    BIN_ELEVATION,
    bin_key,
)

from .synthetic import LATITUDE, LONGITUDE, sun

ROOF = Surface(id="roof", azimuth=180, tilt=35, peak_power=400)
# Every bin there is, so that whatever the sun passes counts as learned.
EVERYWHERE = [
    f"{azimuth}/{elevation}"
    for azimuth in range(360 // BIN_AZIMUTH)
    for elevation in range(90 // BIN_ELEVATION + 1)
]


def _year(
    surface: Surface = ROOF,
    known: dict[str, float] | None = None,
    latitude: float = LATITUDE,
) -> ShadeYear | None:
    maps = {} if known is None else {surface.id: known}
    return shade_years((surface,), maps, latitude, LONGITUDE, 2026)[surface.id]


def test_nothing_learned_and_no_horizon() -> None:
    assert _year() == ShadeYear(0.0, 0.0)


def test_everything_learned() -> None:
    year = _year(known=dict.fromkeys(EVERYWHERE, 0.5))
    assert year.blocked == pytest.approx(0.5)
    assert year.learned == pytest.approx(1.0)


def test_a_horizon_alone() -> None:
    year = _year(replace(ROOF, horizon=parse_horizon("0 20\n360 20")))
    assert 0 < year.blocked < 1
    assert year.learned == 0


def test_a_learned_value_takes_the_place_of_the_horizon() -> None:
    walled = replace(ROOF, horizon=parse_horizon("0 90\n360 90"))
    assert _year(walled) == ShadeYear(1.0, 0.0)
    assert _year(walled, dict.fromkeys(EVERYWHERE, 0.0)) == ShadeYear(0.0, 1.0)


def test_summer_noon_weighs_more_than_a_winter_morning() -> None:
    noon = bin_key(sun(datetime(2026, 6, 18, 12, 0, tzinfo=UTC)))
    morning = bin_key(sun(datetime(2026, 12, 17, 9, 0, tzinfo=UTC)))
    summer, winter = _year(known={noon: 1.0}), _year(known={morning: 1.0})
    assert summer.blocked > 2 * winter.blocked > 0
    assert summer.blocked == summer.learned


def test_a_surface_that_never_sees_the_sun() -> None:
    # Far north of the equator a wall facing north still gets summer evenings,
    # a plane that looks at the ground nothing at all.
    assert _year(replace(ROOF, azimuth=0, tilt=90)) is not None
    assert _year(replace(ROOF, tilt=180)) is None


def test_every_panel_has_its_own_map() -> None:
    surface = replace(ROOF, panels=("a", "b"))
    years = shade_years(
        (surface,),
        {"a": dict.fromkeys(EVERYWHERE, 1.0)},
        LATITUDE,
        LONGITUDE,
        2026,
    )
    assert years == {"a": ShadeYear(1.0, 1.0), "b": ShadeYear(0.0, 0.0)}
