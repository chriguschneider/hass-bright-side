"""The efficiency of a surface is suggested from its own clear hours."""

from __future__ import annotations

import json
from dataclasses import replace
from datetime import UTC, datetime, timedelta
from math import radians, sin

import pytest

from custom_components.bright_side.engine.calibration import MIN_HOURS
from custom_components.bright_side.engine.clearsky import clear_sky_dni, clear_sky_ghi
from custom_components.bright_side.engine.horizon import parse_horizon
from custom_components.bright_side.engine.plant import Plant, Readings, Surface

from .synthetic import AMBIENT, power, sun

SOUTH = Surface(id="south", azimuth=180, tilt=35, peak_power=4000)
NORTH = Surface(id="north", azimuth=0, tilt=35, peak_power=2000)
WALL = Surface(id="wall", azimuth=180, tilt=90, peak_power=1000)
THREE = (SOUTH, NORTH, WALL)
TRUE_EFFICIENCY = 0.87


def clear(where) -> tuple[float, float]:
    """A cloudless sky, its diffuse part a little darker than the model's."""
    dni = clear_sky_dni(where)
    return dni, 0.9 * (clear_sky_ghi(where) - dni * sin(radians(where.elevation)))


def cloudy(where) -> tuple[float, float]:
    return 0.3 * clear_sky_dni(where), 0.4 * clear_sky_ghi(where)


def run_day(plant: Plant, number: int, sky=clear, truth=None, hour=True) -> None:
    """A day in steps of ten minutes; ``truth`` are the surfaces as they are."""
    start = datetime(2026, 6, 21, 3, tzinfo=UTC) + timedelta(days=number)
    real = truth or {
        s.id: replace(s, efficiency=TRUE_EFFICIENCY) for s in plant.surfaces
    }
    for step in range(6 * 18):
        when = start + timedelta(minutes=10 * step)
        where = sun(when)
        dni, dhi = sky(where) if where.elevation > 1 else (0.0, 0.0)
        values = Readings(
            surfaces={s: power(real[s], where, dni, dhi) for s in real},
            ambient=AMBIENT,
        )
        key = when.strftime("%Y-%m-%dT%H") if hour else None
        plant.evaluate(where, values, when.date().isoformat(), key)


def suggested(plant: Plant) -> dict[str, float | None]:
    return {s: v.efficiency for s, v in plant.calibration.suggestions().items()}


def test_an_efficiency_of_87_percent_is_found_within_a_point() -> None:
    plant = Plant(THREE)
    for number in range(4):
        run_day(plant, number)
    for surface, value in suggested(plant).items():
        assert value == pytest.approx(TRUE_EFFICIENCY, abs=0.01), surface


def test_found_even_when_set_far_too_low() -> None:
    """The light then hits its ceiling; the suggestion must not care."""
    plant = Plant([replace(s, efficiency=0.75) for s in THREE])
    for number in range(4):
        run_day(plant, number)
    for value in suggested(plant).values():
        assert value == pytest.approx(TRUE_EFFICIENCY, abs=0.01)


def test_unknown_until_there_are_enough_hours() -> None:
    plant = Plant(THREE)
    run_day(plant, 0)
    found = plant.calibration.suggestions()
    assert all(0 < s.hours < MIN_HOURS for s in found.values())
    assert all(s.efficiency is None for s in found.values())


def test_cloudy_hours_do_not_count() -> None:
    plant = Plant(THREE)
    for number in range(4):
        run_day(plant, number, cloudy)
    assert all(s.hours == 0 for s in plant.calibration.suggestions().values())


def test_without_an_hour_nothing_is_collected() -> None:
    plant = Plant(THREE)
    run_day(plant, 0, hour=False)
    run_day(plant, 1, hour=False)
    assert all(s.hours == 0 for s in plant.calibration.suggestions().values())


def test_a_surface_behind_its_horizon_is_left_out_while_shaded() -> None:
    """Only hours free of shade count, so the shade does not lower the result."""
    # Around noon the sun is hidden behind a tree on the wall's horizon.
    tree = parse_horizon("0 0\n140 0\n150 70\n210 70\n220 0\n360 0")
    wall = replace(WALL, horizon=tree)
    plant = Plant((SOUTH, NORTH, wall))
    for number in range(5):
        run_day(plant, number)
    found = plant.calibration.suggestions()
    assert found["wall"].hours < found["south"].hours
    assert found["wall"].efficiency == pytest.approx(TRUE_EFFICIENCY, abs=0.01)


def test_shade_on_one_panel_does_not_lower_the_suggestion() -> None:
    panels = tuple(f"p{n}" for n in range(4))
    roof = Surface(id="roof", azimuth=180, tilt=35, peak_power=1600, panels=panels)
    plant = Plant((roof, NORTH, WALL))
    real_roof = replace(roof, efficiency=TRUE_EFFICIENCY)
    truth = {s.id: replace(s, efficiency=TRUE_EFFICIENCY) for s in (NORTH, WALL)}
    start = datetime(2026, 6, 21, 3, tzinfo=UTC)
    for step in range(6 * 18 * 4):
        when = start + timedelta(minutes=10 * step)
        where = sun(when)
        dni, dhi = clear(where) if where.elevation > 1 else (0.0, 0.0)
        values = Readings(
            surfaces={s: power(truth[s], where, dni, dhi) for s in truth},
            # p0 sits in the shade of a chimney all day.
            panels={
                p: power(real_roof, where, dni, dhi, 0.0 if p == "p0" else None, 400)
                for p in panels
            },
            ambient=AMBIENT,
        )
        plant.evaluate(
            where, values, when.date().isoformat(), when.strftime("%Y-%m-%dT%H")
        )
    assert suggested(plant)["roof"] == pytest.approx(TRUE_EFFICIENCY, abs=0.01)


def test_it_is_only_a_suggestion() -> None:
    plant = Plant(THREE)
    for number in range(4):
        run_day(plant, number)
    assert suggested(plant)["south"] is not None
    assert [s.efficiency for s in plant.surfaces] == [0.9, 0.9, 0.9]


def test_the_hours_survive_storage() -> None:
    plant = Plant(THREE)
    for number in range(2):
        run_day(plant, number)
    saved = json.loads(json.dumps(plant.calibration.as_dict()))
    restored = Plant(THREE)
    restored.calibration.restore(saved)
    for number in range(2, 4):
        run_day(restored, number)
    assert restored.calibration.suggestions()["south"].hours > MIN_HOURS
    for value in suggested(restored).values():
        assert value == pytest.approx(TRUE_EFFICIENCY, abs=0.01)


@pytest.mark.parametrize(("share", "counts"), [(0.86, False), (0.88, True)])
def test_only_a_sky_with_little_diffuse_light_is_clear(
    share: float, counts: bool
) -> None:
    """The gate: 87 % of the global light must come straight from the sun."""

    def sky(where) -> tuple[float, float]:
        dni = clear_sky_dni(where)
        beam = dni * sin(radians(where.elevation))
        return dni, beam * (1 - share) / share

    # Set as they are, so that the solved light is the invented one.
    plant = Plant([replace(s, efficiency=TRUE_EFFICIENCY) for s in THREE])
    run_day(plant, 0, sky=sky)
    found = plant.calibration.suggestions()
    assert all((s.hours > 0) is counts for s in found.values())
