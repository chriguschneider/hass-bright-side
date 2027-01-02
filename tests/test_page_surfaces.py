"""The roofs in the setup of the page, with the requests of facades.js and flow.js.

What was learned about a panel, its shade and its past days, belongs to the panel
and not to its sensor. So these tests look at the stored data after every change.
"""

from __future__ import annotations

from http import HTTPStatus
from typing import Any

import pytest
from freezegun.api import FrozenDateTimeFactory
from homeassistant.core import HomeAssistant
from homeassistant.helpers import entity_registry as er
from pytest_homeassistant_custom_component.common import MockConfigEntry
from pytest_homeassistant_custom_component.typing import (
    ClientSessionGenerator,
    WebSocketGenerator,
)

from custom_components.bright_side.const import DOMAIN
from custom_components.bright_side.engine.history import Day, History

from .conftest import PANELS
from .synthetic import NOON
from .test_page import FLOW, _ask, _given
from .test_panels import setup, store

TODAY = NOON.date().isoformat()
PAST = NOON.date().replace(day=10).isoformat()
ENERGY = {PANELS[0]: 1000, PANELS[1]: 1100, PANELS[2]: 1200, PANELS[3]: 1300}


class Page:
    """What the page asks Home Assistant for."""

    def __init__(self, hass: HomeAssistant, entry: MockConfigEntry, http, ws) -> None:
        self.hass, self.entry, self.http, self.ws = hass, entry, http, ws

    async def send(self, path: str, data: dict[str, Any]) -> dict[str, Any]:
        answer = await (await self.http.post(f"{FLOW}{path}", json=data)).json()
        await self.hass.async_block_till_done()
        return answer

    async def open(self, surface: str | None = None) -> dict[str, Any]:
        start: dict[str, Any] = {"handler": [self.entry.entry_id, "surface"]}
        if surface:
            start["subentry_id"] = surface
        return await self.send("", start)

    async def close(self, form: dict[str, Any]) -> None:
        answer = await self.http.delete(f"{FLOW}/{form['flow_id']}")
        assert answer.status == HTTPStatus.OK

    async def read(self, surface: str) -> dict[str, Any]:
        """``readSurface``: open the form, take its values, close it."""
        form = await self.open(surface)
        await self.close(form)
        return _given(form)

    async def change(self, surface: str | None, **values: Any) -> dict[str, Any]:
        """The first form, with everything that is not asked as it is."""
        form = await self.open(surface)
        return await self.send(f"/{form['flow_id']}", _given(form) | values)

    async def remove(self, surface: str) -> None:
        await self.ws.send_json_auto_id(
            {
                "type": "config_entries/subentries/delete",
                "entry_id": self.entry.entry_id,
                "subentry_id": surface,
            }
        )
        assert (await self.ws.receive_json())["success"]
        await self.hass.async_block_till_done()

    async def surfaces(self) -> dict[str, dict[str, Any]]:
        layout = (await _ask(self.ws, "layout"))["result"]
        return {s["id"]: s for s in layout["surfaces"]}

    def panels(self) -> list[dict[str, str]]:
        return self.entry.subentries["roof"].data["panels"]

    def knows_shade(self) -> set[str]:
        """The panels with a learned shade."""
        shading = self.entry.runtime_data.coordinator.plant.shading
        return {unit for unit, shade in shading.items() if shade.known_bins}

    def past(self) -> Day:
        return self.entry.runtime_data.history.days.day(PAST)


@pytest.fixture
def noon(freezer: FrozenDateTimeFactory) -> None:
    """Before anybody signs in: a token from later would not be valid yet."""
    freezer.move_to(NOON)


@pytest.fixture
async def page(
    noon: None,
    hass: HomeAssistant,
    config_entry: MockConfigEntry,
    hass_client: ClientSessionGenerator,
    hass_ws_client: WebSocketGenerator,
    hass_storage: dict[str, Any],
) -> Page:
    """A plant that knows the shade of four panels, and what they made one day."""
    history = History()
    history.put(PAST, Day(panels=ENERGY, other=50), TODAY)
    hass_storage[f"{DOMAIN}.{config_entry.entry_id}"] = store(config_entry)
    key = f"{DOMAIN}.{config_entry.entry_id}.history"
    hass_storage[key] = {"version": 1, "key": key, "data": history.as_dict()}
    await setup(hass, config_entry)
    page = Page(hass, config_entry, await hass_client(), await hass_ws_client(hass))
    assert page.knows_shade() == set(PANELS)
    assert page.past() == Day(panels=ENERGY, other=50)
    return page


async def test_another_name_keeps_everything(page: Page) -> None:
    before = await page.read("roof"), page.panels()
    assert (await page.change("roof", name="Main roof"))["type"] == "abort"
    assert (await page.surfaces())["roof"]["name"] == "Main roof"
    assert await page.read("roof") == before[0] | {"name": "Main roof"}
    assert page.panels() == before[1]
    assert page.knows_shade() == set(PANELS)
    assert page.past() == Day(panels=ENERGY, other=50)


async def test_a_replaced_sensor_keeps_shade_and_past(
    page: Page, hass: HomeAssistant
) -> None:
    registry = er.async_get(hass)
    unique_id = f"roof_{PANELS[3]}_shading"
    entity = registry.async_get_entity_id("sensor", DOMAIN, unique_id)
    chosen = [*PANELS[:3], "sensor.optimizer_new"]
    form = await page.change("roof", panel_entities=chosen)
    assert (form["type"], form["step_id"]) == ("form", "replace")
    # What the page builds its question from.
    [field] = form["data_schema"]
    assert field["name"] == "sensor.optimizer_new"
    options = field["selector"]["select"]["options"]
    assert [o["value"] for o in options] == ["new", PANELS[3]]

    # While the question waits nothing is stored, and the page can read again.
    assert (await page.read("roof"))["panel_entities"] == list(PANELS)
    done = await page.send(f"/{form['flow_id']}", {"sensor.optimizer_new": PANELS[3]})
    assert (done["type"], done["reason"]) == ("abort", "reconfigure_successful")

    assert page.panels()[3] == {
        "id": PANELS[3],
        "entity_id": "sensor.optimizer_new",
        "label": "1.4",
    }
    assert page.knows_shade() == set(PANELS)
    assert page.past() == Day(panels=ENERGY, other=50)
    assert registry.async_get_entity_id("sensor", DOMAIN, unique_id) == entity


async def test_a_new_panel_starts_without_and_the_others_keep_theirs(
    page: Page,
) -> None:
    """The page lets the rated power follow the number of panels."""
    assert (await page.read("roof"))["peak_power"] == 1600
    done = await page.change(
        "roof", panel_entities=[*PANELS, "sensor.extra"], peak_power=2000
    )
    assert done["type"] == "abort"
    extra = page.panels()[4]["id"]
    assert page.knows_shade() == set(PANELS)
    plant = page.entry.runtime_data.coordinator.plant
    assert plant.shading[extra].known_bins == 0
    assert page.past() == Day(panels=ENERGY, other=50)

    # Without that, every panel would count as a weaker one and learn anew.
    await page.change("roof", peak_power=1600)
    assert page.knows_shade() == set()


async def test_a_power_that_does_not_divide_keeps_the_shade(page: Page) -> None:
    """The page sends twelve digits of it (``scaled`` in page-surfaces.js)."""
    await page.change("roof", panel_entities=list(PANELS[:3]), peak_power=1200)
    assert page.knows_shade() == set(PANELS[:3])
    await page.change("roof", peak_power=1000)
    assert page.knows_shade() == set()
    # 1000 W of three panels, now of two.
    plant = page.entry.runtime_data.coordinator.plant
    before = plant.learned_with()["roof"]["unit_peak"]
    await page.change("roof", panel_entities=list(PANELS[:2]), peak_power=666.666666667)
    after = page.entry.runtime_data.coordinator.plant.learned_with()["roof"]
    assert after["unit_peak"] == pytest.approx(before, rel=1e-9)


async def test_a_panel_taken_out_loses_what_the_question_says(
    page: Page, hass: HomeAssistant
) -> None:
    done = await page.change("roof", panel_entities=list(PANELS[:3]), peak_power=1200)
    assert done["type"] == "abort"
    assert page.knows_shade() == set(PANELS[:3])
    # Its energy stays in the total of the plant.
    rest = {p: ENERGY[p] for p in PANELS[:3]}
    assert page.past() == Day(panels=rest, other=50 + ENERGY[PANELS[3]])
    registry = er.async_get(hass)
    for key in ("shading", "performance"):
        unique_id = f"roof_{PANELS[3]}_{key}"
        assert registry.async_get_entity_id("sensor", DOMAIN, unique_id) is None
    # The sensor itself is not ours.
    assert hass.states.get(PANELS[3]) is not None


async def test_another_direction_starts_the_shade_again(page: Page) -> None:
    await page.change("roof", azimuth=200)
    assert page.knows_shade() == set()
    assert page.past() == Day(panels=ENERGY, other=50)


async def test_a_roof_is_added_and_taken_out(page: Page, hass: HomeAssistant) -> None:
    before = set(await page.surfaces())
    values = {
        "name": "Garage",
        "azimuth": 90,
        "tilt": 10,
        "peak_power": 800,
        "panel_entities": ["sensor.garage_1", "sensor.garage_2"],
    }
    assert (await page.change(None, **values))["type"] == "create_entry"
    surfaces = await page.surfaces()
    [new] = set(surfaces) - before
    assert await page.read(new) == values | {"efficiency": 90, "used_for_light": True}
    assert [p["power"] for p in surfaces[new]["panels"]] == values["panel_entities"]
    assert page.knows_shade() == set(PANELS)

    await page.remove(new)
    assert set(await page.surfaces()) == before
    assert page.knows_shade() == set(PANELS)
    assert page.past() == Day(panels=ENERGY, other=50)

    await page.remove("roof")
    assert "roof" not in await page.surfaces()
    assert page.past() == Day(other=50 + sum(ENERGY.values()))
    registry = er.async_get(hass)
    entries = er.async_entries_for_config_entry(registry, page.entry.entry_id)
    assert not [e for e in entries if e.config_subentry_id in ("roof", new)]
    await page.entry.runtime_data.coordinator.async_save()


async def test_the_first_roof_of_a_plant_is_added_from_the_page(page: Page) -> None:
    for surface in await page.surfaces():
        await page.remove(surface)
    assert await page.surfaces() == {}
    values = {"name": "Roof", "azimuth": 180, "tilt": 30, "peak_power": 5000}
    done = await page.change(None, **values, power_entity="sensor.string")
    assert done["type"] == "create_entry"
    [surface] = (await page.surfaces()).values()
    assert (surface["power"], surface["panels"]) == ("sensor.string", [])


async def test_what_is_refused_names_its_field_and_stores_nothing(page: Page) -> None:
    before = {s: dict(e.data) for s, e in page.entry.subentries.items()}
    coordinator = page.entry.runtime_data.coordinator

    async def refused(surface: str | None, **values: Any) -> dict[str, Any]:
        answer = await page.change(surface, **values)
        await page.close(answer)
        return answer["errors"]

    assert await refused("roof", peak_power=5) == {"peak_power": "peak_power_too_small"}
    assert await refused("roof", panel_entities=[]) == {"base": "no_power"}
    garage = {"name": "Garage", "azimuth": 90, "tilt": 10, "peak_power": 800}
    assert await refused(None, **garage, panel_entities=[PANELS[0]]) == {
        "panel_entities": "panel_in_use"
    }

    form = await page.change(
        "roof", panel_entities=[*PANELS[:2], "sensor.a", "sensor.b"]
    )
    path = f"/{form['flow_id']}"
    again = await page.send(path, {"sensor.a": PANELS[2], "sensor.b": PANELS[2]})
    # The page asks the same question again, and then somebody cancels it.
    assert again["step_id"] == "replace"
    assert again["errors"] == {"base": "replaced_twice"}
    assert [f["name"] for f in again["data_schema"]] == ["sensor.a", "sensor.b"]
    await page.close(form)

    assert {s: dict(e.data) for s, e in page.entry.subentries.items()} == before
    assert page.entry.runtime_data.coordinator is coordinator
    assert not page.hass.config_entries.subentries.async_progress()
