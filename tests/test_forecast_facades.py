"""The direct sun the forecast expects on every facade (no network)."""

from __future__ import annotations

from dataclasses import replace
from datetime import UTC, datetime, timedelta
from math import radians, sin

import pytest
from homeassistant.core import HomeAssistant
from homeassistant.helpers import entity_registry as er
from pytest_homeassistant_custom_component.common import MockConfigEntry

from custom_components.solar_twin.engine.forecast import Step, forecast, outlook
from custom_components.solar_twin.engine.plant import Facade, Plant
from custom_components.solar_twin.engine.sun import sun_position
from custom_components.solar_twin.sources import Interval

from .synthetic import LATITUDE, LONGITUDE, NOON
from .test_engine_plant import ROOF
from .test_forecast_sensors import fetch, forecast_plant  # noqa: F401

QUARTER = timedelta(minutes=15)
WINDOW = timedelta(hours=3)
THRESHOLD = 200.0
SOUTH = Facade(id="south", azimuth=180)
NORTH = Facade(id="north", azimuth=0)
PLANT = Plant((ROOF,), [SOUTH, NORTH])


def days(start: datetime, count: int, dni: float, dhi: float = 90) -> list[Step]:
    """Quarter hours of an invented clear sky from ``start`` on, as steps."""
    intervals = []
    for n in range(count * 96):
        begin = start + QUARTER * n
        elevation = sun_position(begin + QUARTER / 2, LATITUDE, LONGITUDE).elevation
        lit = elevation > 0
        ghi = dni * sin(radians(elevation)) + dhi if lit else 0.0
        intervals.append(Interval(begin, begin + QUARTER, ghi, dhi if lit else 0.0))
    return forecast(PLANT, intervals, LATITUDE, LONGITUDE)


def look(steps: list[Step], facade: str, now: datetime, midnight: datetime):
    day = timedelta(days=1)
    bounds = [(midnight, midnight + day), (midnight + day, midnight + 2 * day)]
    return outlook(
        steps, facade, THRESHOLD, now, WINDOW, bounds, LATITUDE, LONGITUDE
    )


SUMMER = datetime(2026, 6, 21, tzinfo=UTC)
WINTER = datetime(2026, 12, 21, tzinfo=UTC)


def test_a_north_wall_in_winter_is_zero_all_day() -> None:
    steps = days(WINTER, 2, 600)
    result = look(steps, "north", WINTER + timedelta(hours=9), WINTER)
    assert result.next_hours == 0
    assert result.first_sun is None
    assert result.peak_today.value == 0
    assert result.peak_tomorrow.value == 0
    # The south wall does see the low sun.
    south = look(steps, "south", WINTER + timedelta(hours=9), WINTER)
    assert south.peak_today.value > THRESHOLD


def test_the_peak_of_today_and_tomorrow_is_known_in_the_morning() -> None:
    steps = days(SUMMER, 2, 700)
    now = SUMMER + timedelta(hours=6)
    result = look(steps, "south", now, SUMMER)
    assert result.peak_today.at.date() == SUMMER.date()
    assert result.peak_tomorrow.at.date() == (SUMMER + timedelta(days=1)).date()
    # The same sky twice: the same peak, at the same time of day.
    assert result.peak_tomorrow.value == pytest.approx(
        result.peak_today.value, rel=0.01
    )
    assert result.peak_tomorrow.at - result.peak_today.at == timedelta(days=1)
    assert max(s.facades["south"] for s in steps[:96]) == result.peak_today.value


def test_the_first_sun_is_the_first_step_at_the_threshold() -> None:
    steps = days(SUMMER, 1, 700)
    now = SUMMER + timedelta(hours=3)
    first = look(steps, "south", now, SUMMER).first_sun
    assert first is not None
    assert first > now
    before = [s for s in steps if s.end > now and s.start < first]
    assert all(s.facades["south"] < THRESHOLD for s in before)
    assert next(s for s in steps if s.start == first).facades["south"] >= THRESHOLD


def test_sun_already_there_starts_with_the_current_interval() -> None:
    steps = days(SUMMER, 1, 700)
    noon = SUMMER + timedelta(hours=12)
    # The same for a quarter of an hour, not a new timestamp every minute.
    for minute in (0, 7, 14):
        now = noon + timedelta(minutes=minute)
        assert look(steps, "south", now, SUMMER).first_sun == noon


def test_nothing_expected_within_24_hours_is_unknown() -> None:
    steps = days(WINTER, 3, 600)
    # A sun later than a day ahead does not count.
    now = WINTER + timedelta(days=1, hours=18)
    late = [s for s in steps if s.start >= now + timedelta(hours=25)]
    assert look(late, "south", now, WINTER).first_sun is None


def test_a_passing_cloud_moves_the_first_sun_by_one_step_at_most() -> None:
    steps = days(SUMMER, 1, 700)
    noon = SUMMER + timedelta(hours=12)
    clouded = [
        replace(s, facades={**s.facades, "south": 0.0}) if s.start == noon + QUARTER else s
        for s in steps
    ]
    seen = [
        look(clouded, "south", noon + timedelta(minutes=m), SUMMER).first_sun
        for m in range(0, 60, 5)
    ]
    assert None not in seen
    jumps = [b - a for a, b in zip(seen, seen[1:], strict=False)]
    assert all(timedelta(0) <= j <= QUARTER for j in jumps)


def test_only_the_beam_counts() -> None:
    now = SUMMER + timedelta(hours=9)
    clear = look(days(SUMMER, 1, 700, 50), "south", now, SUMMER)
    hazy = look(days(SUMMER, 1, 700, 400), "south", now, SUMMER)
    assert hazy.next_hours == pytest.approx(clear.next_hours, rel=1e-6)
    assert hazy.peak_today.value == pytest.approx(clear.peak_today.value, rel=1e-6)


def test_a_gap_in_daylight_is_no_value() -> None:
    steps = days(SUMMER, 1, 700)
    # The forecast ends at noon: neither the next hours nor the day are known.
    short = [s for s in steps if s.end <= SUMMER + timedelta(hours=12)]
    now = SUMMER + timedelta(hours=11)
    result = look(short, "south", now, SUMMER)
    assert result.next_hours is None
    assert result.peak_today is None
    assert result.peak_tomorrow is None
    # What it did see still gives a first sun.
    assert result.first_sun == now


def entity(facade: str, key: str) -> str:
    return f"sensor.{facade}_windows_{key}"


@pytest.mark.usefixtures("forecast_plant")
async def test_the_sensors_of_a_facade(hass: HomeAssistant) -> None:
    now = hass.states.get(entity("south", "direct_sun_next_hours"))
    assert float(now.state) > THRESHOLD
    assert now.attributes["unit_of_measurement"] == "W/m²"
    assert now.attributes["attribution"] == "Weather data by Open-Meteo.com"

    first = hass.states.get(entity("south", "sun_expected_at"))
    assert first.attributes["device_class"] == "timestamp"
    assert datetime.fromisoformat(first.state) >= NOON

    today = hass.states.get(entity("south", "direct_sun_peak_today"))
    tomorrow = hass.states.get(entity("south", "direct_sun_peak_tomorrow"))
    assert float(today.state) >= float(now.state)
    assert float(tomorrow.state) == pytest.approx(float(today.state), rel=0.01)
    assert datetime.fromisoformat(today.attributes["at"]).date() == NOON.date()

    north = hass.states.get(entity("north", "direct_sun_peak_today"))
    assert float(north.state) < float(today.state)


@pytest.mark.usefixtures("sunny_plant")
async def test_no_source_no_outlook_entities(hass: HomeAssistant) -> None:
    registry = er.async_get(hass)
    assert not [
        e
        for e in registry.entities.values()
        if any(k in e.unique_id for k in ("next_hours", "sun_expected_at", "_peak_"))
    ]


async def test_the_outlook_is_empty_without_forecast(
    hass: HomeAssistant, sunny_plant: MockConfigEntry
) -> None:
    coordinator = sunny_plant.runtime_data.coordinator
    assert coordinator.data.outlook == {}
