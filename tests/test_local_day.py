"""The day of the clock on the wall, far from UTC and when the clocks change.

The plant stands under the sun of Greenwich while its clocks run elsewhere, so
the sun is high at local midnight and every mistake about the day shows.
"""

from __future__ import annotations

from datetime import UTC, date, datetime, timedelta
from zoneinfo import ZoneInfo

import pytest
from freezegun.api import FrozenDateTimeFactory
from homeassistant.core import HomeAssistant
from pytest_homeassistant_custom_component.common import MockConfigEntry

from custom_components.bright_side.const import CONF_STATION
from custom_components.bright_side.engine.station import HOUR, StationComparison

from .conftest import shine
from .test_entities import tick, value
from .test_station_sensors import STATION, TODAY, YESTERDAY

SUNSHINE = "sensor.bright_side_sunshine_today"
THRESHOLD = "sensor.bright_side_shading_threshold"
MINUTES = timedelta(minutes=1)
SUMMER, WINTER = 200, 350

DAYS = pytest.mark.parametrize(
    ("zone", "day", "hours"),
    [
        ("Pacific/Auckland", date(2026, 7, 15), 24),
        ("Pacific/Auckland", date(2026, 9, 27), 23),
        ("Pacific/Auckland", date(2026, 4, 5), 25),
        ("Pacific/Honolulu", date(2026, 7, 15), 24),
    ],
)


def bounds(zone: str, day: date, hours: int) -> tuple[datetime, datetime]:
    """Start and end of a local day in UTC."""
    start, end = (
        datetime(d.year, d.month, d.day, tzinfo=ZoneInfo(zone)).astimezone(UTC)
        for d in (day, day + timedelta(days=1))
    )
    assert end - start == timedelta(hours=hours)
    return start, end


@DAYS
async def test_sunshine_starts_over_at_local_midnight(
    hass: HomeAssistant,
    config_entry: MockConfigEntry,
    freezer: FrozenDateTimeFactory,
    zone: str,
    day: date,
    hours: int,
) -> None:
    """Also: what passed in a long gap between two updates is not known."""
    await hass.config.async_set_time_zone(zone)
    start, end = bounds(zone, day, hours)

    async def at(when: datetime) -> float:
        shine(hass, when, 700, 90)
        await tick(hass, freezer, when)
        return round(value(hass, SUNSHINE) * 60)

    freezer.move_to(start - 10 * MINUTES)
    shine(hass, start - 10 * MINUTES, 700, 90)
    assert await hass.config_entries.async_setup(config_entry.entry_id)
    await hass.async_block_till_done()
    assert await at(start - 5 * MINUTES) == 5
    assert await at(start) == 0
    assert await at(start + 20 * MINUTES) == 20
    # Longer than twenty minutes: nobody knows whether the sun went on shining.
    assert await at(start + 41 * MINUTES) == 20
    assert await at(end - 10 * MINUTES) == 20
    assert await at(end - 5 * MINUTES) == 25
    assert await at(end) == 0


@DAYS
async def test_the_station_is_compared_by_local_days(
    hass: HomeAssistant,
    config_entry: MockConfigEntry,
    freezer: FrozenDateTimeFactory,
    monkeypatch: pytest.MonkeyPatch,
    zone: str,
    day: date,
    hours: int,
) -> None:
    await hass.config.async_set_time_zone(zone)
    start, end = bounds(zone, day, hours)
    hass.config_entries.async_update_entry(
        config_entry, options={CONF_STATION: STATION}
    )
    freezer.move_to(start)
    assert await hass.config_entries.async_setup(config_entry.entry_id)
    await hass.async_block_till_done()
    comparison = StationComparison()
    config_entry.runtime_data.coordinator.station = comparison
    # One hour on each side of both midnights, 300 W/m² in the twin.
    for first, station in (
        (start - HOUR, 100),
        (start, 200),
        (end - HOUR, 200),
        (end, 400),
    ):
        comparison.observe(first, None)
        for minute in range(0, 61, 2):
            comparison.observe(first + minute * MINUTES, 300)
        comparison.report(first + HOUR, station)
    # From here on only the clock moves, not the light.
    monkeypatch.setattr(comparison, "observe", lambda *_: None)

    def shown(entity_id: str) -> tuple[float, int]:
        state = hass.states.get(entity_id)
        return float(state.attributes["hours"]), round(float(state.state))

    await tick(hass, freezer, end - MINUTES)
    assert shown(TODAY) == (2, 50)
    assert shown(YESTERDAY) == (1, 200)
    await tick(hass, freezer, end + 5 * MINUTES)
    assert shown(TODAY) == (1, -25)
    assert shown(YESTERDAY) == (2, 50)


@pytest.mark.parametrize(
    ("latitude", "local", "threshold"),
    [
        (51.4779, datetime(2026, 3, 31, 23, 50), WINTER),
        (51.4779, datetime(2026, 4, 1, 0, 10), SUMMER),
        (51.4779, datetime(2026, 9, 30, 23, 50), SUMMER),
        (51.4779, datetime(2026, 10, 1, 0, 10), WINTER),
        (-51.4779, datetime(2026, 3, 31, 23, 50), SUMMER),
        (-51.4779, datetime(2026, 4, 1, 0, 10), WINTER),
        (-51.4779, datetime(2026, 9, 30, 23, 50), WINTER),
        (-51.4779, datetime(2026, 10, 1, 0, 10), SUMMER),
    ],
)
async def test_the_season_follows_the_hemisphere(
    hass: HomeAssistant,
    config_entry: MockConfigEntry,
    freezer: FrozenDateTimeFactory,
    latitude: float,
    local: datetime,
    threshold: int,
) -> None:
    """From April to September it is summer in the north, winter in the south."""
    await hass.config.async_set_time_zone("Pacific/Auckland")
    hass.config.latitude = latitude
    freezer.move_to(local.replace(tzinfo=ZoneInfo("Pacific/Auckland")).astimezone(UTC))
    assert await hass.config_entries.async_setup(config_entry.entry_id)
    await hass.async_block_till_done()
    assert value(hass, THRESHOLD) == threshold
