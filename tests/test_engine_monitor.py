"""A panel that stays weak on sunny days is reported; shade and weak roofs are not."""

from __future__ import annotations

import json
from datetime import timedelta

from custom_components.bright_side.engine.monitor import REPORT_DAYS, PanelMonitor
from custom_components.bright_side.engine.plant import Plant, Readings, Surface

from .synthetic import AMBIENT, MORNING, power, powers, sun
from .test_engine_plant import NORTH, PANELS, ROOF, WALL


def run_day(
    plant: Plant,
    number: int,
    factors: dict[str, float] | None = None,
    dni: float = 700,
    shaded_at_noon: dict[str, float] | None = None,
) -> None:
    """One day; ``factors`` scale what a panel delivers all day."""
    start = MORNING + timedelta(days=number, hours=-3)
    for step in range(25):
        where = sun(start + timedelta(minutes=30 * step))
        noon = shaded_at_noon if 160 < where.azimuth < 200 else {}
        panels = {
            p: power(ROOF, where, dni, 90, (noon or {}).get(p, 1.0), peak=400)
            * (factors or {}).get(p, 1.0)
            for p in PANELS
        }
        values = Readings(
            surfaces=powers((NORTH, WALL), where, dni, 90),
            panels=panels,
            ambient=AMBIENT,
        )
        plant.evaluate(where, values, f"day-{number}")


def weak(plant: Plant) -> dict[str, float]:
    return plant.monitor.problems()["south"]


def test_a_dead_panel_is_reported_after_three_sunny_days() -> None:
    plant = Plant((ROOF, NORTH, WALL))
    for number in range(REPORT_DAYS):
        run_day(plant, number, {"p3": 0.0})
    # A day only counts once the next one has begun.
    run_day(plant, REPORT_DAYS)
    assert weak(plant) == {"p3": 1.0}


def test_two_sunny_days_are_not_enough() -> None:
    plant = Plant((ROOF, NORTH, WALL))
    for number in range(REPORT_DAYS - 1):
        run_day(plant, number, {"p3": 0.0})
    run_day(plant, REPORT_DAYS - 1)
    assert weak(plant) == {}


def test_a_cloudy_day_does_not_count_or_reset() -> None:
    plant = Plant((ROOF, NORTH, WALL))
    run_day(plant, 0, {"p3": 0.0})
    run_day(plant, 1, {"p3": 0.0})
    run_day(plant, 2, {"p3": 0.0}, dni=100)
    run_day(plant, 3, {"p3": 0.0})
    # Two sunny days so far: the cloudy one did not count ...
    assert weak(plant) == {}
    run_day(plant, 4)
    # ... and did not start over either.
    assert weak(plant) == {"p3": 1.0}


def test_a_recovered_panel_is_no_longer_reported() -> None:
    plant = Plant((ROOF, NORTH, WALL))
    for number in range(REPORT_DAYS):
        run_day(plant, number, {"p3": 0.0})
    run_day(plant, REPORT_DAYS)
    assert weak(plant) == {"p3": 1.0}
    run_day(plant, REPORT_DAYS + 1)
    assert weak(plant) == {}


def test_learned_shade_is_not_a_fault() -> None:
    plant = Plant((ROOF, NORTH, WALL))
    for number in range(8):
        run_day(plant, number, shaded_at_noon={"p0": 0.25})
    assert weak(plant) == {}


def test_an_evenly_weaker_surface_is_nobodys_fault() -> None:
    plant = Plant((ROOF, NORTH, WALL))
    everyone = {p: 0.4 for p in PANELS}
    for number in range(6):
        run_day(plant, number, everyone)
    assert weak(plant) == {}


def test_a_surface_with_one_panel_is_not_watched() -> None:
    single = Surface(id="single", azimuth=180, tilt=35, peak_power=400, panels=("a",))
    plain = Surface(id="plain", azimuth=180, tilt=35, peak_power=400)
    assert PanelMonitor({"s": ("a", "b"), "single": ("a",), "plain": ()}).watched == (
        "s",
    )
    assert Plant((single, plain)).monitor.watched == ()


def test_the_count_survives_storage() -> None:
    plant = Plant((ROOF, NORTH, WALL))
    for number in range(2):
        run_day(plant, number, {"p3": 0.0})
    saved = json.loads(json.dumps(plant.monitor.as_dict()))
    restored = Plant((ROOF, NORTH, WALL))
    restored.monitor.restore(saved)
    run_day(restored, 2, {"p3": 0.0})
    run_day(restored, 3)
    assert weak(restored) == {"p3": 1.0}
