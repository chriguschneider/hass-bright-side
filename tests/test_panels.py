"""Panels keep their identity and label: migration, rename, replacement (#58)."""

from __future__ import annotations

from freezegun.api import FrozenDateTimeFactory
from homeassistant.core import HomeAssistant
from homeassistant.data_entry_flow import FlowResultType
from homeassistant.helpers import entity_registry as er
from pytest_homeassistant_custom_component.common import MockConfigEntry

from custom_components.bright_side import async_migrate_entry
from custom_components.bright_side.const import DOMAIN
from custom_components.bright_side.coordinator import LIGHT_MODEL
from custom_components.bright_side.engine.shading import ShadingMap
from custom_components.bright_side.panels import assign, derived_labels

from .conftest import PANELS, shine
from .synthetic import NOON, sun

PANEL = {"name": "Roof", "azimuth": 180, "tilt": 35, "peak_power": 1600}
SURFACE = {**PANEL, "efficiency": 90, "used_for_light": True}


def learned() -> dict:
    """A shading map that knows one sun position, as the store keeps it."""
    shading = ShadingMap()
    for day in ("2026-06-18", "2026-06-19", "2026-06-20"):
        shading.learn(sun(NOON), day, 0.4)
    assert shading.known_bins == 1
    return shading.as_dict()


def store(entry: MockConfigEntry) -> dict:
    """What the version before panel ids wrote: keyed by entity ID."""
    return {
        "version": 1,
        "minor_version": 1,
        "key": f"{DOMAIN}.{entry.entry_id}",
        "data": {
            "light_model": LIGHT_MODEL,
            "shading": {panel: learned() for panel in PANELS},
            "monitor": {"streak": {PANELS[2]: 3}, "loss": {PANELS[2]: 0.8}},
        },
    }


def labels(entry: MockConfigEntry, surface: str = "roof") -> list[str]:
    return [p["label"] for p in entry.subentries[surface].data["panels"]]


async def setup(hass: HomeAssistant, entry: MockConfigEntry) -> None:
    shine(hass, NOON, 700, 90)
    assert await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()


def test_derived_labels() -> None:
    assert derived_labels(PANELS) == {p: f"1.{n}" for n, p in enumerate(PANELS, 1)}
    grid = ["sensor.a_panel_1_1_power", "sensor.a_panel_2_1_power"]
    assert list(derived_labels(grid).values()) == ["1.1", "2.1"]
    both = [*grid, "sensor.a_panel_2_2_power"]
    assert list(derived_labels(both).values()) == ["1.1", "2.1", "2.2"]
    # Only numbers that touch the part that differs are part of a numbering.
    house = ["sensor.house_2_panel_1", "sensor.house_2_panel_2"]
    assert list(derived_labels(house).values()) == ["1", "2"]
    sides = ["sensor.left_1_1_power", "sensor.right_1_2_power"]
    assert list(derived_labels(sides).values()) == ["left 1.1", "right 1.2"]
    assert derived_labels(["sensor.x"]) == {"sensor.x": "1"}
    assert list(derived_labels(["sensor.p", "sensor.p_2"]).values()) == ["1", "2"]


def test_labels_are_unique_and_never_change() -> None:
    # Derived alone, both would be "2".
    panels = assign([], ["sensor.opt_power_2", "sensor.opt_power"])
    assert [p["label"] for p in panels] == ["2", "1"]
    assert len({p["id"] for p in panels}) == 2

    first = assign([], ["sensor.a_1_power", "sensor.a_2_power"])
    grown = assign(first, ["sensor.a_1_power", "sensor.a_2_power", "sensor.b_x"])
    # Derived from all three, the first two would now be "a 1" and "a 2".
    assert grown[:2] == first
    assert len({p["label"] for p in grown}) == 3


def test_a_replacement_keeps_id_and_label() -> None:
    before = assign([], ["sensor.a_1_power", "sensor.a_2_power"])
    after = assign(
        before,
        ["sensor.a_1_power", "sensor.new_power"],
        {"sensor.new_power": "sensor.a_2_power"},
    )
    assert after[1] == {**before[1], "entity_id": "sensor.new_power"}


async def test_migration_keeps_everything(
    hass: HomeAssistant, config_entry: MockConfigEntry, hass_storage
) -> None:
    """An entry and a store written before panel ids lose nothing."""
    registry = er.async_get(hass)
    # A user who gave a panel sensor an entity ID of their own.
    registry.async_get_or_create(
        "sensor",
        DOMAIN,
        f"roof_{PANELS[0]}_shading",
        suggested_object_id="mine",
        config_entry=config_entry,
        config_subentry_id="roof",
    )
    hass_storage[f"{DOMAIN}.{config_entry.entry_id}"] = store(config_entry)
    assert config_entry.minor_version == 1

    await setup(hass, config_entry)
    assert config_entry.minor_version == 3
    panels = config_entry.subentries["roof"].data["panels"]
    assert panels == [
        {"id": p, "entity_id": p, "label": f"1.{n}"} for n, p in enumerate(PANELS, 1)
    ]
    assert "panel_entities" not in config_entry.subentries["roof"].data
    assert "panels" not in config_entry.subentries["back"].data

    assert hass.states.get("sensor.mine") is not None
    assert hass.states.get("sensor.roof_panel_1_2_shading") is not None
    coordinator = config_entry.runtime_data.coordinator
    assert all(coordinator.plant.shading[p].known_bins >= 1 for p in PANELS)
    weak = hass.states.get("binary_sensor.roof_weak_panel")
    assert weak.attributes["panels"] == ["1.3"]

    # Running it again changes nothing.
    before = {s: dict(e.data) for s, e in config_entry.subentries.items()}
    assert await async_migrate_entry(hass, config_entry)
    assert {s: dict(e.data) for s, e in config_entry.subentries.items()} == before


async def test_duplicate_labels_are_made_unique_by_the_migration(
    hass: HomeAssistant, config_entry: MockConfigEntry
) -> None:
    subentry = config_entry.subentries["roof"]
    hass.config_entries.async_update_subentry(
        config_entry,
        subentry,
        data={
            **subentry.data,
            "panel_entities": ["sensor.opt_power_2", "sensor.opt_power"],
        },
    )
    assert await async_migrate_entry(hass, config_entry)
    assert labels(config_entry) == ["2", "1"]


async def test_panels_get_the_whole_number_of_their_sensor(
    hass: HomeAssistant, config_entry: MockConfigEntry
) -> None:
    """Minor version 2 dropped the numbers all panels share (#78)."""

    def surface(names: list[str]) -> None:
        subentry = config_entry.subentries["roof"]
        data = {k: v for k, v in subentry.data.items() if k != "panel_entities"}
        data["panels"] = [
            {"id": f"id{n}", "entity_id": p, "label": name}
            for n, (p, name) in enumerate(zip(PANELS, names, strict=True))
        ]
        hass.config_entries.async_update_subentry(config_entry, subentry, data=data)
        hass.config_entries.async_update_entry(config_entry, minor_version=2)

    surface(["1", "2", "3", "4"])
    assert await async_migrate_entry(hass, config_entry)
    assert config_entry.minor_version == 3
    assert labels(config_entry) == ["1.1", "1.2", "1.3", "1.4"]
    panels = config_entry.subentries["roof"].data["panels"]
    assert [p["id"] for p in panels] == ["id0", "id1", "id2", "id3"]

    # A label from elsewhere stays: the panel got a new sensor since.
    surface(["1", "old", "3", "4"])
    assert await async_migrate_entry(hass, config_entry)
    assert labels(config_entry) == ["1.1", "old", "1.3", "1.4"]

    # Two panels with one label would share the names of their entities.
    surface(["1", "1.1", "3", "4"])
    assert await async_migrate_entry(hass, config_entry)
    assert labels(config_entry) == ["1", "1.1", "3", "4"]


# Unique IDs of the synthetic plant. They are in every user's entity registry:
# a change here orphans entities and their history.
UNIQUE_IDS = sorted(
    [
        "greenwich_direct_normal_irradiance",
        "greenwich_diffuse_horizontal_irradiance",
        "greenwich_global_horizontal_irradiance",
        "greenwich_direct_horizontal_irradiance",
        "greenwich_clear_sky_dni",
        "greenwich_clear_sky_index",
        "greenwich_shading_threshold",
        "greenwich_model_error",
        "greenwich_sunshine_today",
        "greenwich_sunshine",
        "greenwich_irradiance_valid",
        "greenwich_shading_threshold_summer",
        "greenwich_shading_threshold_winter",
        "roof_surface_irradiance",
        "roof_expected_power",
        "roof_performance",
        "roof_suggested_efficiency",
        *(f"roof_{p}_{key}" for p in PANELS for key in ("shading", "performance")),
        "roof_weak_panel",
        "back_surface_irradiance",
        "back_expected_power",
        "back_performance",
        "back_suggested_efficiency",
        "back_shading",
        "wall_surface_irradiance",
        "wall_expected_power",
        "wall_performance",
        "wall_suggested_efficiency",
        "wall_shading",
        "south_facade_irradiance",
        "south_shade",
        "north_facade_irradiance",
        "north_shade",
    ]
)


async def test_unique_ids_of_the_synthetic_plant(
    hass: HomeAssistant, sunny_plant: MockConfigEntry
) -> None:
    registry = er.async_get(hass)
    found = er.async_entries_for_config_entry(registry, sunny_plant.entry_id)
    assert sorted(e.unique_id for e in found) == UNIQUE_IDS


async def test_a_renamed_sensor_keeps_its_panel(
    hass: HomeAssistant,
    config_entry: MockConfigEntry,
    freezer: FrozenDateTimeFactory,
    hass_storage,
) -> None:
    # Shading is unknown while the sun is behind the panel or down.
    freezer.move_to(NOON)
    registry = er.async_get(hass)
    source = registry.async_get_or_create(
        "sensor", "test", "optimizer_1", suggested_object_id="roof_panel_1_1_power"
    )
    assert source.entity_id == PANELS[0]
    hass_storage[f"{DOMAIN}.{config_entry.entry_id}"] = store(config_entry)
    await setup(hass, config_entry)
    before = config_entry.runtime_data.coordinator

    registry.async_update_entity(PANELS[0], new_entity_id="sensor.renamed_power")
    hass.states.async_set(
        "sensor.renamed_power",
        hass.states.get(PANELS[0]).state,
        {"unit_of_measurement": "W"},
    )
    await hass.async_block_till_done()

    panel = config_entry.subentries["roof"].data["panels"][0]
    assert panel == {
        "id": PANELS[0],
        "entity_id": "sensor.renamed_power",
        "label": "1.1",
    }
    # Reloaded with the new sensor.
    coordinator = config_entry.runtime_data.coordinator
    assert coordinator is not before
    assert coordinator.plant.shading[PANELS[0]].known_bins >= 1
    assert float(hass.states.get("sensor.roof_panel_1_1_shading").state) >= 0


async def _reconfigure(hass: HomeAssistant, entry: MockConfigEntry, panels):
    result = await entry.start_subentry_reconfigure_flow(hass, "roof")
    return await hass.config_entries.subentries.async_configure(
        result["flow_id"], {**SURFACE, "panel_entities": panels}
    )


async def test_replaced_new_and_removed_panels(
    hass: HomeAssistant, config_entry: MockConfigEntry, hass_storage
) -> None:
    hass_storage[f"{DOMAIN}.{config_entry.entry_id}"] = store(config_entry)
    await setup(hass, config_entry)
    registry = er.async_get(hass)
    assert registry.async_get_entity_id("sensor", DOMAIN, f"roof_{PANELS[2]}_shading")

    # Panel 3 is gone, panel 4 got a new optimizer, and one panel is new.
    chosen = [*PANELS[:2], "sensor.optimizer_new", "sensor.extra_power"]
    result = await _reconfigure(hass, config_entry, chosen)
    assert result["type"] is FlowResultType.FORM
    assert result["step_id"] == "replace"
    configure = hass.config_entries.subentries.async_configure
    result = await configure(
        result["flow_id"],
        {"sensor.optimizer_new": PANELS[3], "sensor.extra_power": PANELS[3]},
    )
    assert result["errors"] == {"base": "replaced_twice"}
    result = await configure(
        result["flow_id"],
        {"sensor.optimizer_new": PANELS[3], "sensor.extra_power": "new"},
    )
    assert result["type"] is FlowResultType.ABORT
    await hass.async_block_till_done()

    panels = config_entry.subentries["roof"].data["panels"]
    assert [p["entity_id"] for p in panels] == chosen
    assert panels[2] == {"id": PANELS[3], "entity_id": chosen[2], "label": "1.4"}
    extra = panels[3]
    assert extra["id"] not in PANELS
    assert len({p["label"] for p in panels}) == 4

    coordinator = config_entry.runtime_data.coordinator
    assert coordinator.plant.shading[PANELS[3]].known_bins >= 1
    assert coordinator.plant.shading[extra["id"]].known_bins == 0
    assert PANELS[2] not in coordinator.plant.shading
    # The replaced panel keeps its entities, the removed one leaves none.
    assert hass.states.get("sensor.roof_panel_1_4_shading") is not None
    for key in ("shading", "performance"):
        unique_id = f"roof_{PANELS[2]}_{key}"
        assert registry.async_get_entity_id("sensor", DOMAIN, unique_id) is None
    assert registry.async_get_entity_id(
        "sensor", DOMAIN, f"roof_{extra['id']}_shading"
    )
    await coordinator.async_save()
    saved = hass_storage[f"{DOMAIN}.{config_entry.entry_id}"]["data"]
    shade = hass_storage[f"{DOMAIN}.{config_entry.entry_id}.shading"]["data"]
    assert PANELS[2] not in shade["shading"]
    assert PANELS[2] not in saved["monitor"]["streak"]


async def test_only_removed_panels_need_no_question(
    hass: HomeAssistant, sunny_plant: MockConfigEntry
) -> None:
    result = await _reconfigure(hass, sunny_plant, list(PANELS[1:]))
    assert result["type"] is FlowResultType.ABORT
    await hass.async_block_till_done()
    assert labels(sunny_plant) == ["1.2", "1.3", "1.4"]
    assert hass.states.get("sensor.roof_panel_1_1_shading") is None


async def test_a_panel_belongs_to_one_surface(
    hass: HomeAssistant, sunny_plant: MockConfigEntry
) -> None:
    result = await hass.config_entries.subentries.async_init(
        (sunny_plant.entry_id, "surface"), context={"source": "user"}
    )
    result = await hass.config_entries.subentries.async_configure(
        result["flow_id"],
        {**SURFACE, "name": "Garage", "panel_entities": [PANELS[0], "sensor.g"]},
    )
    assert result["errors"] == {"panel_entities": "panel_in_use"}
    assert result["description_placeholders"]["detail"] == f"{PANELS[0]} (Roof)"

    # Its own panels are no conflict for the surface that has them.
    result = await _reconfigure(hass, sunny_plant, list(PANELS))
    assert result["type"] is FlowResultType.ABORT
    assert labels(sunny_plant) == ["1.1", "1.2", "1.3", "1.4"]
