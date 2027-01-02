"""What was learned survives a restart, damaged data and a changed surface (#60)."""

from __future__ import annotations

import json
import logging
from collections.abc import Iterator
from pathlib import Path
from typing import Any
from unittest.mock import AsyncMock, patch

import pytest
from freezegun.api import FrozenDateTimeFactory
from homeassistant.config_entries import ConfigEntryState
from homeassistant.core import HomeAssistant
from pytest_homeassistant_custom_component.common import MockConfigEntry

from custom_components.bright_side.const import (
    CONF_FORECAST_SOURCE,
    CONF_STATION,
    CONF_STATION_CADENCE,
    DOMAIN,
    SOURCE_OPEN_METEO,
    STATION_HOURLY,
)
from custom_components.bright_side.coordinator import LIGHT_MODEL
from custom_components.bright_side.sources import SourceError

from .conftest import PANELS, shine
from .synthetic import NIGHT

FIXTURE = Path(__file__).parent / "fixtures" / "store_v1.json"
FETCH = "custom_components.bright_side.sources.open_meteo.async_fetch"
STATION = "sensor.invented_station_global_radiation"
KEY = f"{DOMAIN}.greenwich"
SHADE_KEY = f"{KEY}.shading"
# What each section holds; sunshine is stored as two keys.
SECTIONS = {
    "thresholds": ("thresholds",),
    "demand": ("demand",),
    "sunshine": ("sunshine_day", "sunshine_seconds"),
    "shading": ("shading",),
    "learned_with": ("learned_with",),
    "monitor": ("monitor",),
    "calibration": ("calibration",),
    "score": ("score",),
    "station": ("station",),
    "forecast": ("forecast",),
    "set_aside": ("set_aside",),
}


def stored() -> dict[str, Any]:
    """The fixture, with what two clear days leave empty filled in by hand."""
    data = json.loads(FIXTURE.read_text())["data"]
    data["light_model"] = LIGHT_MODEL
    data["thresholds"] = {"summer": 250.0, "winter": 420.0}
    # The hit rate keeps the threshold of the day (June: summer).
    data["score"]["threshold"] = 250.0
    data["sunshine_seconds"] = 3600
    data["monitor"] |= {
        "positions": ["8/4", "9/5"],
        "today": {PANELS[0]: [0.8, 4]},
        "streak": {PANELS[0]: 2},
        "loss": {PANELS[0]: 0.6},
    }
    data["set_aside"] = {PANELS[1]: "2026-06-20"}
    return data


@pytest.fixture(autouse=True)
def offline() -> Iterator[AsyncMock]:
    """No forecast arrives, so the stored one is what the plant has."""
    with patch(FETCH, AsyncMock(side_effect=SourceError("offline"))) as mock:
        yield mock


async def load(
    hass: HomeAssistant,
    entry: MockConfigEntry,
    freezer: FrozenDateTimeFactory,
    hass_storage: dict[str, Any],
    data: dict[str, Any],
) -> None:
    """Set the plant up with a forecast and a station, on ``data`` as stored."""
    await hass.config.async_set_time_zone("Europe/London")
    hass.config_entries.async_update_entry(
        entry,
        options={
            **entry.options,
            CONF_FORECAST_SOURCE: SOURCE_OPEN_METEO,
            CONF_STATION: STATION,
            CONF_STATION_CADENCE: STATION_HOURLY,
        },
    )
    hass_storage[KEY] = {"version": 1, "minor_version": 1, "key": KEY, "data": data}
    # The moment the fixture was written: night, so nothing new is learned.
    freezer.move_to(NIGHT)
    shine(hass, NIGHT, 0, 0)
    assert await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done(wait_background_tasks=True)
    assert entry.state is ConfigEntryState.LOADED


def saved(entry: MockConfigEntry) -> dict[str, Any]:
    """What the plant would write now to its two stores, as one."""
    coordinator = entry.runtime_data.coordinator
    main = coordinator._data_to_save()
    main.pop("calibrated_with", None)
    return json.loads(json.dumps(main | coordinator._shade_data()))


def section(data: dict[str, Any], name: str) -> dict[str, Any]:
    return {key: data.get(key) for key in SECTIONS[name]}


async def test_stored_file_of_the_first_beta_loads(
    hass: HomeAssistant,
    config_entry: MockConfigEntry,
    freezer: FrozenDateTimeFactory,
    hass_storage,
    caplog: pytest.LogCaptureFixture,
) -> None:
    """What rests on the light of that version starts over, the rest stays.

    Its beam limit was too low (#76), so shading, weak panels and calibration
    were learned from a light that was partly wrong.
    """
    data = json.loads(FIXTURE.read_text())["data"]
    data["monitor"]["streak"] = {PANELS[0]: 2}
    await load(hass, config_entry, freezer, hass_storage, data)
    assert "not readable" not in caplog.text
    after = saved(config_entry)
    assert after["light_model"] == LIGHT_MODEL
    for name in SECTIONS:
        if name in ("shading", "monitor", "calibration"):
            assert section(after, name) != section(data, name), name
        else:
            assert section(after, name) == section(data, name), name
    assert not any(after["shading"].values())
    assert not any(after["calibration"]["hours"].values())


async def test_everything_survives_a_restart(
    hass: HomeAssistant,
    config_entry: MockConfigEntry,
    freezer: FrozenDateTimeFactory,
    hass_storage,
) -> None:
    data = stored()
    await load(hass, config_entry, freezer, hass_storage, data)
    for name in SECTIONS:
        assert section(saved(config_entry), name) == section(data, name), name
    # Unload writes, setup reads it back.
    assert await hass.config_entries.async_reload(config_entry.entry_id)
    await hass.async_block_till_done(wait_background_tasks=True)
    for name in SECTIONS:
        assert section(saved(config_entry), name) == section(data, name), name


# Every section damaged in a way that once raised in setup.
DAMAGE = {
    "thresholds": {"thresholds": {"summer": "damaged-xyz"}},
    "demand": {"demand": ["damaged-xyz"]},
    "sunshine": {"sunshine_seconds": "damaged-xyz"},
    # Issue #60: a bin without "total".
    "shading": {"shading": {PANELS[1]: {"8/4": {"day": "damaged-xyz", "count": 1}}}},
    "learned_with": {"learned_with": {"roof": {"tilt": "damaged-xyz"}}},
    "monitor": {"monitor": {"today": {PANELS[0]: ["damaged-xyz", 1]}}},
    "calibration": {"calibration": {"hours": {"roof": ["damaged-xyz"]}}},
    # Issue #60: an invalid "last".
    "score": {"score": {**stored()["score"], "last": "damaged-xyz"}},
    "station": {"station": {"buckets": {"damaged-xyz": [600, 1, 600, 1]}}},
    "forecast": {"forecast": "damaged-xyz"},
    "set_aside": {"set_aside": {PANELS[1]: "damaged-xyz"}},
}


@pytest.mark.parametrize("damaged", list(DAMAGE))
async def test_a_damaged_section_starts_empty(
    hass: HomeAssistant,
    config_entry: MockConfigEntry,
    freezer: FrozenDateTimeFactory,
    hass_storage,
    caplog: pytest.LogCaptureFixture,
    damaged: str,
) -> None:
    data = stored()
    caplog.set_level(logging.WARNING)
    await load(hass, config_entry, freezer, hass_storage, {**data, **DAMAGE[damaged]})
    after = saved(config_entry)
    if damaged == "thresholds":
        # The hit rate takes the threshold in force, now the default one.
        del after["score"]["threshold"], data["score"]["threshold"]
    for name in SECTIONS:
        if name != damaged:
            assert section(after, name) == section(data, name), name
    # One warning that names the section and shows nothing of its content.
    warnings = [r for r in caplog.records if "not readable" in r.getMessage()]
    assert [r.getMessage() for r in warnings] == [
        f"Stored {damaged} not readable, it starts empty"
    ]
    assert "damaged-xyz" not in caplog.text

    # Empty means as if the section had never been stored.
    assert await hass.config_entries.async_unload(config_entry.entry_id)
    without = {k: v for k, v in data.items() if k not in SECTIONS[damaged]}
    hass_storage[KEY]["data"] = without
    del hass_storage[SHADE_KEY]
    assert await hass.config_entries.async_setup(config_entry.entry_id)
    await hass.async_block_till_done(wait_background_tasks=True)
    assert section(after, damaged) == section(saved(config_entry), damaged)


async def test_nobody_set_aside_leaves_the_file_as_it_was(
    hass: HomeAssistant,
    config_entry: MockConfigEntry,
    freezer: FrozenDateTimeFactory,
    hass_storage,
) -> None:
    data = stored()
    del data["set_aside"]
    await load(hass, config_entry, freezer, hass_storage, data)
    assert saved(config_entry).keys() == data.keys()


async def test_a_removed_panel_is_not_set_aside_any_more(
    hass: HomeAssistant,
    config_entry: MockConfigEntry,
    freezer: FrozenDateTimeFactory,
    hass_storage,
) -> None:
    data = stored()
    data["set_aside"]["long gone"] = "2026-06-20"
    await load(hass, config_entry, freezer, hass_storage, data)
    assert saved(config_entry)["set_aside"] == {PANELS[1]: "2026-06-20"}
    panels = config_entry.subentries["roof"].data["panels"]
    after = await change_roof(
        hass, config_entry, panels=[p for p in panels if p["id"] != PANELS[1]]
    )
    assert "set_aside" not in after


async def test_store_that_is_no_object_loads(
    hass: HomeAssistant,
    config_entry: MockConfigEntry,
    freezer: FrozenDateTimeFactory,
    hass_storage,
) -> None:
    await load(hass, config_entry, freezer, hass_storage, ["damaged"])


async def test_shading_demand_stays_on_across_a_restart(
    hass: HomeAssistant, sunny_plant: MockConfigEntry
) -> None:
    """In the dead band between 75 and 100 % of the threshold, on stays on."""
    coordinator = sunny_plant.runtime_data.coordinator
    south = coordinator.data.plant.facades["south"]
    await coordinator.async_set_threshold("summer", south * 0.9)
    assert coordinator.data.demand["south"] is True
    # The sun now gives 85 % of the threshold: no reason to switch on, nor off.
    await coordinator.async_set_threshold("summer", south / 0.85)
    assert coordinator.data.demand["south"] is True

    assert await hass.config_entries.async_reload(sunny_plant.entry_id)
    await hass.async_block_till_done()
    coordinator = sunny_plant.runtime_data.coordinator
    assert coordinator.thresholds["summer"] == pytest.approx(south / 0.85)
    assert coordinator.data.plant.facades["south"] == pytest.approx(south)
    assert coordinator.data.demand["south"] is True
    assert hass.states.get("binary_sensor.south_windows_shade").state == "on"


async def change_roof(
    hass: HomeAssistant, entry: MockConfigEntry, **changes: Any
) -> dict[str, Any]:
    """Change the roof in its form; the entry reloads. Returns what it stores."""
    subentry = entry.subentries["roof"]
    hass.config_entries.async_update_subentry(
        entry, subentry, data={**subentry.data, **changes}
    )
    await hass.async_block_till_done(wait_background_tasks=True)
    assert entry.state is ConfigEntryState.LOADED
    return saved(entry)


@pytest.mark.parametrize("changes", [{"azimuth": 170}, {"tilt": 30}])
async def test_moved_surface_starts_over(
    hass: HomeAssistant,
    config_entry: MockConfigEntry,
    freezer: FrozenDateTimeFactory,
    hass_storage,
    changes: dict[str, Any],
) -> None:
    data = stored()
    await load(hass, config_entry, freezer, hass_storage, data)
    assert all(data["shading"][p] for p in PANELS)
    after = await change_roof(hass, config_entry, **changes)
    assert all(after["shading"][p] == {} for p in PANELS)
    assert after["calibration"]["hours"]["roof"] == []
    # The other surfaces keep what they learned.
    for other in ("back", "wall"):
        assert after["shading"][other] == data["shading"][other]
        assert (
            after["calibration"]["hours"][other] == data["calibration"]["hours"][other]
        )
    # Learned from now on with the new direction.
    assert after["learned_with"]["roof"] == {
        **data["learned_with"]["roof"],
        **changes,
    }


async def test_changed_efficiency_learns_shading_anew(
    hass: HomeAssistant,
    config_entry: MockConfigEntry,
    freezer: FrozenDateTimeFactory,
    hass_storage,
) -> None:
    """Accepting the suggestion: the shading starts over, the suggestion stays."""
    data = stored()
    await load(hass, config_entry, freezer, hass_storage, data)
    after = await change_roof(hass, config_entry, efficiency=85)
    assert all(after["shading"][p] == {} for p in PANELS)
    assert after["shading"]["back"] == data["shading"]["back"]
    assert after["calibration"] == data["calibration"]
    assert after["learned_with"]["roof"]["efficiency"] == 0.85


async def test_changed_rated_power_scales_the_calibration(
    hass: HomeAssistant,
    config_entry: MockConfigEntry,
    freezer: FrozenDateTimeFactory,
    hass_storage,
) -> None:
    data = stored()
    await load(hass, config_entry, freezer, hass_storage, data)
    after = await change_roof(hass, config_entry, peak_power=2000)
    assert all(after["shading"][p] == {} for p in PANELS)
    assert after["calibration"]["hours"]["roof"] == pytest.approx(
        [v * 1600 / 2000 for v in data["calibration"]["hours"]["roof"]], abs=1e-4
    )
    assert after["calibration"]["hours"]["back"] == data["calibration"]["hours"]["back"]


async def test_store_without_learned_with_counts_as_present(
    hass: HomeAssistant,
    config_entry: MockConfigEntry,
    freezer: FrozenDateTimeFactory,
    hass_storage,
) -> None:
    """Written before this was stored: learned with the values set today."""
    data = stored()
    del data["learned_with"]
    config_entry_roof = config_entry.subentries["roof"]
    hass.config_entries.async_update_subentry(
        config_entry, config_entry_roof, data={**config_entry_roof.data, "tilt": 30}
    )
    await load(hass, config_entry, freezer, hass_storage, data)
    after = saved(config_entry)
    assert after["shading"] == data["shading"]
    assert after["calibration"] == data["calibration"]
