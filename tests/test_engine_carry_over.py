"""What was learned follows a surface that changed (issue #60)."""

from __future__ import annotations

from dataclasses import replace
from datetime import timedelta
from math import radians, sin

import pytest

from custom_components.bright_side.engine.calibration import MIN_HOURS, Calibration
from custom_components.bright_side.engine.clearsky import clear_sky_dni, clear_sky_ghi
from custom_components.bright_side.engine.plant import Plant, Readings, Surface
from custom_components.bright_side.engine.shading import ShadingMap

from .synthetic import AMBIENT, MORNING, power, sun

PANELS = ("p1", "p2", "p3", "p4")
# The real roof: its panels deliver 85 % of their rating; 90 % is configured.
REAL = Surface(
    id="roof", azimuth=180, tilt=35, peak_power=1600, efficiency=0.85, panels=PANELS
)
CONFIGURED = replace(REAL, efficiency=0.9)
BACK = Surface(id="back", azimuth=0, tilt=35, peak_power=2000)
WALL = Surface(id="wall", azimuth=180, tilt=90, peak_power=1000)
DAYS = ("2026-06-19", "2026-06-20", "2026-06-21")
NEXT_DAY = "2026-06-22"


def _moments():
    """Every ten minutes of a summer day while the sun is up."""
    start = MORNING - timedelta(hours=5)
    return [sun(start + timedelta(minutes=10 * n)) for n in range(6 * 15)]


def _readings(where) -> Readings:
    """A cloudless sky on the real roof, a chimney on p1 in the morning."""
    dni = clear_sky_dni(where)
    dhi = 0.9 * (clear_sky_ghi(where) - dni * sin(radians(where.elevation)))
    panels = {
        p: power(
            REAL,
            where,
            dni,
            dhi,
            0.3 if p == "p1" and where.azimuth < 150 else None,
            peak=400,
        )
        for p in PANELS
    }
    return Readings(
        surfaces={s.id: power(s, where, dni, dhi) for s in (BACK, WALL)},
        panels=panels,
        ambient=AMBIENT,
    )


def _learned(roof: Surface) -> Plant:
    plant = Plant((roof, BACK, WALL))
    for day in DAYS:
        for n, where in enumerate(_moments()):
            plant.evaluate(where, _readings(where), day, f"{day}T{n // 6:02d}")
    return plant


def _carried(before: Plant, roof: Surface) -> Plant:
    """A plant with the changed roof and what ``before`` learned, restored."""
    plant = Plant(
        (roof, BACK, WALL),
        shading={
            p: ShadingMap.from_dict(m.as_dict()) for p, m in before.shading.items()
        },
    )
    plant.calibration.restore(before.calibration.as_dict())
    plant.carry_over(before.learned_with())
    return plant


def _worst(plant: Plant, fresh: Plant) -> float:
    """The largest difference of the roof's expected power, as a share.

    Each plant in its own light, as it solves it from the next day's readings.
    """
    worst = 0.0
    for where in _moments():
        if where.elevation < 15:
            continue
        ours = plant.evaluate(where, _readings(where), NEXT_DAY).panels
        theirs = fresh.evaluate(where, _readings(where), NEXT_DAY).panels
        for p in PANELS:
            if p in ours:
                mine, other = ours[p].expected_power, theirs[p].expected_power
                worst = max(worst, abs(mine - other) / other)
    return worst


def _converted(before: Plant, roof: Surface) -> Plant:
    """The beam shares scaled with the light the same power now stands for."""
    old = before.learned_with()["roof"]
    factor = old["unit_peak"] * old["efficiency"] / (roof.panel_peak * roof.efficiency)
    shading = {}
    for p, m in before.shading.items():
        data = m.as_dict()
        if p in PANELS:
            for b in data.values():
                b["total"] *= factor
                b["history"] = [v * factor for v in b["history"]]
        shading[p] = ShadingMap.from_dict(data)
    return Plant((roof, BACK, WALL), shading=shading)


@pytest.mark.parametrize(
    "changed",
    [
        # Accepting the suggestion: 90 % configured, 85 % real.
        replace(CONFIGURED, efficiency=0.85),
        replace(CONFIGURED, efficiency=0.8),
        replace(CONFIGURED, peak_power=1800),
        replace(CONFIGURED, efficiency=0.85, used_for_light=False),
    ],
)
def test_converted_shading_misses_two_percent(changed: Surface) -> None:
    """Why a new rating starts over: converting is not within 2 % of fresh.

    The rule of issue #60. A shaded bin holds mostly sky light, which does not
    scale with the beam share, and the roof's light enters the solved light.
    """
    before = _learned(replace(CONFIGURED, used_for_light=changed.used_for_light))
    assert before.shading["p1"].known_bins > 5
    assert _worst(_converted(before, changed), _learned(changed)) > 0.02


@pytest.mark.parametrize(
    "changed",
    [
        replace(CONFIGURED, azimuth=170),
        replace(CONFIGURED, tilt=30),
        replace(CONFIGURED, efficiency=0.85),
        replace(CONFIGURED, peak_power=1800),
    ],
)
def test_changed_surface_learns_shading_anew(changed: Surface) -> None:
    before = _learned(CONFIGURED)
    after = _carried(before, changed)
    assert all(after.shading[p].known_bins == 0 for p in PANELS)
    # The other surfaces keep theirs.
    assert after.shading["back"].as_dict() == before.shading["back"].as_dict()
    # Starting over is as good as learning with the right values from the start.
    for day in DAYS:
        for n, where in enumerate(_moments()):
            after.evaluate(where, _readings(where), day, f"{day}T{n // 6:02d}")
    assert _worst(after, _learned(changed)) < 1e-9


def test_unchanged_surface_keeps_everything() -> None:
    before = _learned(CONFIGURED)
    after = _carried(before, CONFIGURED)
    for p in PANELS:
        assert after.shading[p].as_dict() == before.shading[p].as_dict()
    assert after.calibration.as_dict() == before.calibration.as_dict()


@pytest.mark.parametrize(
    "changed", [replace(CONFIGURED, azimuth=170), replace(CONFIGURED, tilt=30)]
)
def test_moved_surface_calibrates_anew(changed: Surface) -> None:
    before = _calibrated()
    assert before.calibration.suggestions()["roof"].hours > 0
    after = _carried(before, changed)
    assert after.calibration.suggestions()["roof"].hours == 0
    assert (
        after.calibration.suggestions()["back"]
        == before.calibration.suggestions()["back"]
    )


def _calibrated() -> Plant:
    """The roof with enough clear hours for a suggestion of the real 85 %."""
    plant = Plant((CONFIGURED, BACK, WALL))
    plant.calibration.restore(
        {"hours": {s: [REAL.efficiency] * MIN_HOURS for s in ("roof", "back")}}
    )
    return plant


def test_accepted_efficiency_is_not_counted_twice() -> None:
    """The suggestion stays where it was once it is applied."""
    before = _calibrated()
    suggested = before.calibration.suggestions()["roof"]
    assert suggested.efficiency == pytest.approx(REAL.efficiency)
    after = _carried(before, replace(CONFIGURED, efficiency=suggested.efficiency))
    assert after.calibration.suggestions()["roof"] == suggested


@pytest.mark.parametrize(
    "changed",
    [
        replace(CONFIGURED, peak_power=2000),
        # One panel more: the same rating spread over five.
        replace(CONFIGURED, panels=(*PANELS, "p5")),
    ],
)
def test_changed_rated_power_moves_the_suggestion(changed: Surface) -> None:
    """Ratios are taken per rated power: a bigger rating, a lower share."""
    before = _calibrated()
    suggested = before.calibration.suggestions()["roof"].efficiency
    after = _carried(before, changed)
    assert after.calibration.suggestions()["roof"].efficiency == pytest.approx(
        suggested * CONFIGURED.panel_peak / changed.panel_peak
    )


@pytest.mark.parametrize(
    ("before_roof", "after_roof"),
    [
        (replace(CONFIGURED, panels=()), CONFIGURED),
        (CONFIGURED, replace(CONFIGURED, panels=())),
    ],
)
def test_switched_sensors_calibrate_anew(
    before_roof: Surface, after_roof: Surface
) -> None:
    """One sensor or one per panel: every ratio is an efficiency, not scaled."""
    before = Plant((before_roof, BACK, WALL))
    before.calibration.restore({"hours": {"roof": [REAL.efficiency] * MIN_HOURS}})
    after = _carried(before, after_roof)
    assert after.calibration.suggestions()["roof"].hours == 0
    assert (
        after.calibration.suggestions()["back"]
        == before.calibration.suggestions()["back"]
    )


def test_data_without_basis_counts_as_present() -> None:
    before = _learned(CONFIGURED)
    plant = Plant((replace(CONFIGURED, tilt=20), BACK, WALL), shading=before.shading)
    plant.carry_over({"roof": {}})
    for p in PANELS:
        assert plant.shading[p].as_dict() == before.shading[p].as_dict()


def test_unreadable_basis_changes_nothing() -> None:
    before = _learned(CONFIGURED)
    plant = Plant((replace(CONFIGURED, tilt=20), BACK, WALL), shading=before.shading)
    with pytest.raises(ValueError):
        plant.carry_over({"roof": {"tilt": 35}, "back": {"tilt": "steep"}})
    assert plant.shading["p1"].as_dict() == before.shading["p1"].as_dict()


def test_restore_is_all_or_nothing() -> None:
    calibration = Calibration(["roof"])
    calibration.restore({"hour": "h", "hours": {"roof": [0.9]}})
    with pytest.raises(ValueError):
        calibration.restore({"hour": "other", "hours": {"roof": ["x"]}})
    assert calibration.as_dict()["hour"] == "h"
    with pytest.raises(KeyError):
        ShadingMap.from_dict({"1/2": {"day": "d", "count": 1, "history": []}})
