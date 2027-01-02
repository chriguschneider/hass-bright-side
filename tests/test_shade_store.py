"""The learned shading has a store of its own, written once an hour (#158)."""

from __future__ import annotations

import copy
import logging
from collections.abc import Iterator
from datetime import timedelta
from typing import Any
from unittest.mock import patch

import pytest
from freezegun.api import FrozenDateTimeFactory
from homeassistant.core import CoreState, HomeAssistant
from homeassistant.helpers.storage import Store
from pytest_homeassistant_custom_component.common import (
    MockConfigEntry,
    async_fire_time_changed,
)

from custom_components.bright_side.const import DOMAIN
from custom_components.bright_side.coordinator import LIGHT_MODEL

from .conftest import PANELS, shine
from .synthetic import NIGHT, NOON

KEY = f"{DOMAIN}.greenwich"
SHADE_KEY = f"{KEY}.shading"
UNITS = {*PANELS, "back", "wall"}


def bins(value: float) -> dict[str, Any]:
    return {"8/4": {"day": "2026-06-01", "total": value, "count": 1, "history": [0.5]}}


def shading(value: float) -> dict[str, Any]:
    return {unit: bins(value) for unit in UNITS}


def envelope(key: str, data: Any) -> dict[str, Any]:
    return {"version": 1, "minor_version": 1, "key": key, "data": data}


def old_main(value: float = 0.25) -> dict[str, Any]:
    """The main store as the version before wrote it."""
    return {
        "light_model": LIGHT_MODEL,
        "thresholds": {"summer": 250.0, "winter": 420.0},
        "shading": shading(value),
        "learned_with": {},
    }


def shade_store(value: float) -> dict[str, Any]:
    return {"light_model": LIGHT_MODEL, "shading": shading(value), "learned_with": {}}


@pytest.fixture(autouse=True)
def night(freezer: FrozenDateTimeFactory) -> Iterator[None]:
    """Nothing new is learned unless a test lets the sun shine."""
    freezer.move_to(NIGHT)
    yield


async def set_up(hass: HomeAssistant, entry: MockConfigEntry) -> None:
    await hass.config.async_set_time_zone("Europe/London")
    shine(hass, NIGHT, 0, 0)
    assert await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done(wait_background_tasks=True)


def learned(entry: MockConfigEntry) -> dict[str, Any]:
    plant = entry.runtime_data.coordinator.plant
    return {unit: shade.as_dict() for unit, shade in plant.shading.items()}


async def test_the_first_start_moves_the_shading(
    hass: HomeAssistant, config_entry: MockConfigEntry, hass_storage
) -> None:
    hass_storage[KEY] = envelope(KEY, old_main())
    await set_up(hass, config_entry)
    moved = hass_storage[SHADE_KEY]["data"]
    assert moved["shading"] == shading(0.25)
    assert moved["light_model"] == LIGHT_MODEL
    assert set(moved["learned_with"]) == {"roof", "back", "wall"}

    await config_entry.runtime_data.coordinator.async_save()
    main = hass_storage[KEY]["data"]
    assert "shading" not in main and "learned_with" not in main
    assert main["calibrated_with"] == moved["learned_with"]
    assert main["thresholds"] == {"summer": 250.0, "winter": 420.0}
    # The version before reads this store as one that has no shade yet.
    assert hass_storage[KEY]["version"] == 1
    assert hass_storage[KEY]["minor_version"] == 1

    assert await hass.config_entries.async_reload(config_entry.entry_id)
    await hass.async_block_till_done(wait_background_tasks=True)
    assert learned(config_entry) == shading(0.25)


async def test_the_main_store_keeps_the_shading_until_the_new_one_is_written(
    hass: HomeAssistant,
    config_entry: MockConfigEntry,
    hass_storage,
    caplog: pytest.LogCaptureFixture,
) -> None:
    """Home Assistant only logs a write that fails."""
    real = Store.async_save

    async def save(self: Store, data: Any) -> None:
        if self.key != SHADE_KEY:
            await real(self, data)

    hass_storage[KEY] = envelope(KEY, old_main())
    with patch.object(Store, "async_save", save):
        await set_up(hass, config_entry)
        await config_entry.runtime_data.coordinator.async_save()
    assert SHADE_KEY not in hass_storage
    assert hass_storage[KEY]["data"]["shading"] == shading(0.25)
    assert "Shading not written" in caplog.text

    await config_entry.runtime_data.coordinator.async_save()
    assert hass_storage[SHADE_KEY]["data"]["shading"] == shading(0.25)
    assert "shading" not in hass_storage[KEY]["data"]


async def test_a_stop_between_the_two_writes_loses_nothing(
    hass: HomeAssistant, config_entry: MockConfigEntry, hass_storage
) -> None:
    hass_storage[KEY] = envelope(KEY, old_main())
    await set_up(hass, config_entry)
    # Stopped here: the new store is written, the main one is still the old.
    assert hass_storage[KEY]["data"] == old_main()
    assert hass_storage[SHADE_KEY]["data"]["shading"] == shading(0.25)
    assert learned(config_entry) == shading(0.25)


async def test_with_both_the_shade_store_counts(
    hass: HomeAssistant, config_entry: MockConfigEntry, hass_storage
) -> None:
    """The main store has shading beside it after going back a version: less."""
    hass_storage[KEY] = envelope(KEY, old_main(0.1))
    hass_storage[SHADE_KEY] = envelope(SHADE_KEY, shade_store(0.75))
    await set_up(hass, config_entry)
    assert learned(config_entry) == shading(0.75)


@pytest.mark.parametrize(
    "broken",
    [
        "damaged-xyz",
        {"light_model": LIGHT_MODEL},
        {"light_model": LIGHT_MODEL, "shading": {PANELS[0]: {"8/4": "damaged-xyz"}}},
    ],
)
@pytest.mark.parametrize("in_main", [True, False])
async def test_a_broken_shade_store(
    hass: HomeAssistant,
    config_entry: MockConfigEntry,
    hass_storage,
    caplog: pytest.LogCaptureFixture,
    broken: Any,
    in_main: bool,
) -> None:
    main = old_main()
    if not in_main:
        del main["shading"], main["learned_with"]
        main["calibrated_with"] = {}
    hass_storage[KEY] = envelope(KEY, main)
    hass_storage[SHADE_KEY] = envelope(SHADE_KEY, broken)
    await set_up(hass, config_entry)
    assert "Stored shading store not readable" in caplog.text
    # The harness logs what is stored; only what the integration says counts.
    assert not any(
        "damaged-xyz" in r.getMessage()
        for r in caplog.records
        if r.name.startswith("custom_components")
    )
    assert config_entry.runtime_data.coordinator.thresholds["summer"] == 250.0
    if in_main:
        assert learned(config_entry) == shading(0.25)
        assert hass_storage[SHADE_KEY]["data"]["shading"] == shading(0.25)
    else:
        assert not any(learned(config_entry).values())


async def test_a_missing_shade_store_is_reported(
    hass: HomeAssistant,
    config_entry: MockConfigEntry,
    hass_storage,
    caplog: pytest.LogCaptureFixture,
) -> None:
    main = old_main()
    del main["shading"], main["learned_with"]
    hass_storage[KEY] = envelope(KEY, {**main, "calibrated_with": {}})
    await set_up(hass, config_entry)
    assert "Stored shading is missing" in caplog.text
    assert config_entry.runtime_data.coordinator.thresholds["summer"] == 250.0


async def test_a_broken_main_store_keeps_the_shading(
    hass: HomeAssistant,
    config_entry: MockConfigEntry,
    hass_storage,
    caplog: pytest.LogCaptureFixture,
) -> None:
    caplog.set_level(logging.WARNING)
    hass_storage[KEY] = envelope(KEY, ["damaged"])
    hass_storage[SHADE_KEY] = envelope(SHADE_KEY, shade_store(0.75))
    await set_up(hass, config_entry)
    assert "only the shading is kept" in caplog.text
    assert learned(config_entry) == shading(0.75)


async def test_a_new_plant_warns_of_nothing(
    hass: HomeAssistant,
    config_entry: MockConfigEntry,
    caplog: pytest.LogCaptureFixture,
) -> None:
    await set_up(hass, config_entry)
    assert await hass.config_entries.async_reload(config_entry.entry_id)
    await hass.async_block_till_done(wait_background_tasks=True)
    assert "Stored" not in caplog.text
    assert "Shading not written" not in caplog.text


async def test_a_changed_surface_is_written_to_both_at_once(
    hass: HomeAssistant, config_entry: MockConfigEntry, hass_storage
) -> None:
    """Or a stop would reset the calibration again with the old values."""
    await set_up(hass, config_entry)
    coordinator = config_entry.runtime_data.coordinator
    before = copy.deepcopy(coordinator.plant.learned_with())
    await coordinator.async_save()
    old_shade = copy.deepcopy(hass_storage[SHADE_KEY])

    roof = config_entry.subentries["roof"]
    hass.config_entries.async_update_subentry(
        config_entry, roof, data={**roof.data, "peak_power": 2000}
    )
    await hass.async_block_till_done(wait_background_tasks=True)
    assert hass_storage[SHADE_KEY]["data"]["learned_with"] != before

    # Even beside an outdated shade store each keeps to its own values.
    coordinator = config_entry.runtime_data.coordinator
    coordinator.plant.calibration.restore({"hours": {"roof": [0.8]}})
    await coordinator.async_save()
    main = copy.deepcopy(hass_storage[KEY])
    assert await hass.config_entries.async_unload(config_entry.entry_id)
    hass_storage[KEY] = main
    hass_storage[SHADE_KEY] = old_shade
    await set_up(hass, config_entry)
    plant = config_entry.runtime_data.coordinator.plant
    assert plant.calibration.as_dict()["hours"]["roof"] == [0.8]


async def test_written_once_an_hour_and_only_when_changed(
    hass: HomeAssistant,
    sunny_plant: MockConfigEntry,
    freezer: FrozenDateTimeFactory,
) -> None:
    written: list[str] = []
    real = Store._async_write_data

    async def write(self: Store, data: Any) -> None:
        written.append(self.key)
        await real(self, data)

    async def pass_time(start: int, end: int, sun: bool) -> None:
        for minute in range(start, end, 2):
            now = NOON + timedelta(minutes=minute)
            freezer.move_to(now)
            shine(hass, now, 700 if sun else 0, 90 if sun else 0)
            async_fire_time_changed(hass)
            await hass.async_block_till_done(wait_background_tasks=True)

    key = f"{DOMAIN}.{sunny_plant.entry_id}"
    with patch.object(Store, "_async_write_data", write):
        await pass_time(2, 60, True)
        assert written.count(f"{key}.shading") == 0
        assert written.count(key) == 3
        # Stops before the second hour is full.
        await pass_time(60, 116, True)
        assert written.count(f"{key}.shading") == 1
        # Night: what was due is written, then nothing more.
        await pass_time(720, 800, False)
        count = written.count(f"{key}.shading")
        await pass_time(800, 940, False)
        assert written.count(f"{key}.shading") == count


async def test_unload_writes_it_and_removal_removes_both(
    hass: HomeAssistant, config_entry: MockConfigEntry, hass_storage
) -> None:
    await set_up(hass, config_entry)
    assert hass.state is CoreState.running
    coordinator = config_entry.runtime_data.coordinator
    coordinator.plant.shading["back"] = type(coordinator.plant.shading["back"])()
    del hass_storage[SHADE_KEY]
    assert await hass.config_entries.async_unload(config_entry.entry_id)
    assert SHADE_KEY in hass_storage
    assert KEY in hass_storage
    await hass.config_entries.async_remove(config_entry.entry_id)
    await hass.async_block_till_done()
    assert SHADE_KEY not in hass_storage
    assert KEY not in hass_storage
