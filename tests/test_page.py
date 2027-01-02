"""The page in the sidebar: the switch, its commands, the stored arrangement."""

from __future__ import annotations

from datetime import UTC, date, datetime, timedelta
from http import HTTPStatus
from types import MappingProxyType
from typing import Any
from unittest.mock import patch

import pytest
from freezegun.api import FrozenDateTimeFactory
from homeassistant.components import frontend
from homeassistant.config_entries import ConfigEntryState, ConfigSubentry
from homeassistant.const import EVENT_PANELS_UPDATED
from homeassistant.core import HomeAssistant
from homeassistant.helpers.storage import Store
from pytest_homeassistant_custom_component.common import (
    MockConfigEntry,
    async_capture_events,
)
from pytest_homeassistant_custom_component.typing import (
    ClientSessionGenerator,
    WebSocketGenerator,
)

from custom_components.bright_side.config_flow import CHANGE_ENERGY
from custom_components.bright_side.const import (
    CONF_ENERGY,
    CONF_FORECAST_SOURCE,
    CONF_NO_HUMOUR,
    CONF_SEASON,
    CONF_SIDEBAR,
    CONF_STATION,
    CONF_SUMMER_STATES,
    CONF_UPDATE_INTERVAL,
    CONF_WEATHER_ENTITY,
    DOMAIN,
    SOURCE_METEOSWISS,
)
from custom_components.bright_side.page import PAGE_PATH

from .conftest import PANELS, SUBENTRIES
from .synthetic import LATITUDE
from .test_forecast_sensors import fetch, forecast_plant, history  # noqa: F401

CHIMNEY = {
    "type": "chimney",
    "surface": "Back roof",
    "row": 1,
    "column": 2,
    "width": 1,
    "height": 0.5,
}


def _panel(hass: HomeAssistant) -> frontend.Panel | None:
    return hass.data.get(frontend.DATA_PANELS, {}).get(PAGE_PATH)


async def _switch(hass: HomeAssistant, entry: MockConfigEntry, on: bool) -> None:
    """As the options form does it."""
    flow = await hass.config_entries.options.async_init(entry.entry_id)
    await hass.config_entries.options.async_configure(
        flow["flow_id"], {CONF_UPDATE_INTERVAL: 5, CONF_SIDEBAR: on}
    )
    await hass.async_block_till_done()


async def _ask(client, command: str, **values: Any) -> dict:
    await client.send_json_auto_id({"type": f"{DOMAIN}/{command}", **values})
    return await client.receive_json()


# --- In the sidebar ---------------------------------------------------------


async def test_the_page_comes_and_goes_with_the_option(
    hass: HomeAssistant, sunny_plant: MockConfigEntry
) -> None:
    assert _panel(hass) is None

    await _switch(hass, sunny_plant, True)
    panel = _panel(hass)
    assert panel is not None
    assert (panel.sidebar_title, panel.require_admin) == ("Bright Side", False)

    await _switch(hass, sunny_plant, False)
    assert _panel(hass) is None


async def test_the_page_goes_with_the_entry(
    hass: HomeAssistant, sunny_plant: MockConfigEntry
) -> None:
    await _switch(hass, sunny_plant, True)
    assert await hass.config_entries.async_unload(sunny_plant.entry_id)
    assert _panel(hass) is None

    assert await hass.config_entries.async_setup(sunny_plant.entry_id)
    await hass.async_block_till_done()
    assert _panel(hass) is not None

    await hass.config_entries.async_remove(sunny_plant.entry_id)
    await hass.async_block_till_done()
    assert _panel(hass) is None


async def test_the_page_is_served_beside_the_card_and_only_on_demand(
    hass: HomeAssistant,
    sunny_plant: MockConfigEntry,
    hass_client: ClientSessionGenerator,
) -> None:
    await _switch(hass, sunny_plant, True)
    url = _panel(hass).config["_panel_custom"]["module_url"]
    assert url not in hass.data[frontend.DATA_EXTRA_MODULE_URL].urls
    response = await (await hass_client()).get(url)
    assert response.status == HTTPStatus.OK
    assert "bright-side-page" in await response.text()


async def test_a_taken_address_does_not_stop_the_plant(
    hass: HomeAssistant,
    sunny_plant: MockConfigEntry,
    caplog: pytest.LogCaptureFixture,
) -> None:
    frontend.async_register_built_in_panel(
        hass, "lovelace", "Mine", frontend_url_path=PAGE_PATH
    )
    await _switch(hass, sunny_plant, True)
    assert sunny_plant.runtime_data.coordinator.last_update_success
    assert "the address /bright-side is taken" in caplog.text

    # What belongs to somebody else stays.
    await _switch(hass, sunny_plant, False)
    assert _panel(hass).sidebar_title == "Mine"


async def test_the_page_stays_while_the_entry_reloads(
    hass: HomeAssistant, sunny_plant: MockConfigEntry
) -> None:
    """Home Assistant leaves a page that is gone, even for a moment."""
    await _switch(hass, sunny_plant, True)
    changes = async_capture_events(hass, EVENT_PANELS_UPDATED)
    for subentry in list(sunny_plant.subentries.values())[:2]:
        # Two in a row: the second reload waits for the first.
        hass.config_entries.async_update_subentry(
            sunny_plant, subentry, title=f"{subentry.title} 2"
        )
    await hass.async_block_till_done()
    assert sunny_plant.state is ConfigEntryState.LOADED
    assert _panel(hass) is not None
    assert changes == []


async def test_open_cards_hear_about_every_change(
    hass: HomeAssistant,
    sunny_plant: MockConfigEntry,
    hass_ws_client: WebSocketGenerator,
    hass_read_only_access_token: str,
) -> None:
    """Two windows: what one changes, the other one reads again."""
    client = await hass_ws_client(hass)
    other = await hass_ws_client(hass, hass_read_only_access_token)
    assert (await _ask(other, "changes"))["success"]

    await _ask(
        client,
        "arrangement/set",
        entry_id=sunny_plant.entry_id,
        arrangement={"rotate": 90},
    )
    told = await other.receive_json()
    assert (told["type"], told["event"]) == ("event", None)
    assert (await _ask(other, "layout"))["result"]["arrangement"] == {"rotate": 90}

    subentry = next(iter(sunny_plant.subentries.values()))
    hass.config_entries.async_update_subentry(sunny_plant, subentry, title="New name")
    await hass.async_block_till_done()
    # Told once the plant can be asked, so the new name is in the answer.
    assert (await other.receive_json())["type"] == "event"
    layout = (await _ask(other, "layout"))["result"]
    assert "New name" in [p["name"] for p in layout["surfaces"] + layout["facades"]]


@pytest.mark.parametrize("action", ["accept", "forget"])
async def test_open_cards_hear_about_an_accepted_shade(
    hass: HomeAssistant,
    sunny_plant: MockConfigEntry,
    hass_ws_client: WebSocketGenerator,
    action: str,
) -> None:
    client = await hass_ws_client(hass)
    other = await hass_ws_client(hass)
    wall = {"entry_id": sunny_plant.entry_id, "surface": "wall"}
    if action == "forget":
        assert (await _ask(client, "shading/accept", **wall))["success"]
    assert (await _ask(other, "changes"))["success"]

    reply = await _ask(client, f"shading/{action}", **{**wall, "surface": "shed"})
    assert reply["error"]["code"] == "not_found"
    assert (await _ask(client, f"shading/{action}", **wall))["success"]
    # Told once, before the next question is answered: silence would show as well.
    told = await _ask(other, "shading")
    assert (told["type"], told["event"]) == ("event", None)
    shading = await other.receive_json()
    assert shading["type"] == "result"
    learned = next(
        p["blocked"] for p in shading["result"]["panels"] if p["surface"] == "wall"
    )
    assert bool(learned) is (action == "accept")


async def test_the_page_goes_when_the_entry_does_not_come_back(
    hass: HomeAssistant, sunny_plant: MockConfigEntry
) -> None:
    await _switch(hass, sunny_plant, True)
    with patch(
        "custom_components.bright_side.create_devices", side_effect=RuntimeError
    ):
        hass.config_entries.async_update_subentry(
            sunny_plant, sunny_plant.subentries["south"], title="Other"
        )
        await hass.async_block_till_done()
    assert sunny_plant.state is ConfigEntryState.SETUP_ERROR
    assert _panel(hass) is None


async def test_two_plants_share_the_page(
    hass: HomeAssistant,
    sunny_plant: MockConfigEntry,
    hass_ws_client: WebSocketGenerator,
) -> None:
    """Set up as today only one can be, but nothing here depends on that."""
    other = MockConfigEntry(
        domain=DOMAIN,
        entry_id="hut",
        title="Hut",
        options={CONF_SIDEBAR: True},
        subentries_data=SUBENTRIES[1:2],
    )
    other.add_to_hass(hass)
    assert await hass.config_entries.async_setup(other.entry_id)
    await hass.async_block_till_done()
    await _switch(hass, sunny_plant, True)

    client = await hass_ws_client(hass)
    plants = (await _ask(client, "page"))["result"]["plants"]
    assert {p["title"] for p in plants} == {"Bright Side", "Hut"}
    layout = (await _ask(client, "layout", entry_id="hut"))["result"]
    assert [s["name"] for s in layout["surfaces"]] == ["Back roof"]

    assert await hass.config_entries.async_unload(other.entry_id)
    assert _panel(hass) is not None
    assert await hass.config_entries.async_unload(sunny_plant.entry_id)
    assert _panel(hass) is None


# --- What it asks for --------------------------------------------------------


async def test_inputs_without_forecast_and_station(
    hass: HomeAssistant,
    sunny_plant: MockConfigEntry,
    hass_ws_client: WebSocketGenerator,
    hass_read_only_access_token: str,
) -> None:
    await _switch(hass, sunny_plant, True)
    client = await hass_ws_client(hass, hass_read_only_access_token)
    result = (await _ask(client, "page"))["result"]
    # What the tab Weather reads; the season depends on the day of the run.
    assert result.pop("season")["by"] == "calendar"
    entities = result.pop("entities")
    assert sorted(entities) == ["summer", "sunshine_today", "threshold", "winter"]
    for name, entity_id in entities.items():
        domain = "number" if name in ("summer", "winter") else "sensor"
        assert entity_id.startswith(f"{domain}.")
        assert hass.states.get(entity_id) is not None
    assert result == {
        "plants": [{"entry_id": sunny_plant.entry_id, "title": "Bright Side"}],
        "forecast": None,
        "station": None,
        "no_humour": False,
        "needs": [],
        "compared": 0,
        "total": 4,
    }
    assert (await _ask(client, "score"))["result"] == {
        "window": 30,
        "days": [],
        "error": None,
        "bias": None,
    }


@pytest.mark.parametrize(("state", "season"), [("on", "summer"), ("off", "winter")])
async def test_the_page_hears_which_threshold_holds(
    hass: HomeAssistant,
    sunny_plant: MockConfigEntry,
    hass_ws_client: WebSocketGenerator,
    state: str,
    season: str,
) -> None:
    hass.states.async_set("binary_sensor.warm_half", state)
    hass.config_entries.async_update_entry(
        sunny_plant,
        options={
            **sunny_plant.options,
            CONF_SEASON: "binary_sensor.warm_half",
            CONF_SUMMER_STATES: ["on"],
        },
    )
    await hass.async_block_till_done()

    client = await hass_ws_client(hass)
    result = (await _ask(client, "page"))["result"]
    assert result["season"] == {"now": season, "by": "entity"}
    # The season entity itself is not named.
    assert "warm_half" not in str(result)


async def test_everybody_hears_that_somebody_has_no_humour(
    hass: HomeAssistant,
    sunny_plant: MockConfigEntry,
    hass_ws_client: WebSocketGenerator,
    hass_read_only_access_token: str,
) -> None:
    client = await hass_ws_client(hass, hass_read_only_access_token)
    assert (await _ask(client, "page"))["result"]["no_humour"] is False

    flow = await hass.config_entries.options.async_init(sunny_plant.entry_id)
    await hass.config_entries.options.async_configure(
        flow["flow_id"], {CONF_UPDATE_INTERVAL: 5, CONF_NO_HUMOUR: True}
    )
    await hass.async_block_till_done()

    assert sunny_plant.options[CONF_NO_HUMOUR] is True
    assert (await _ask(client, "page"))["result"]["no_humour"] is True


async def test_inputs_are_named_without_the_place(
    hass: HomeAssistant,
    forecast_plant: MockConfigEntry,  # noqa: F811
    hass_ws_client: WebSocketGenerator,
) -> None:
    station = "sensor.my_village_radiation"
    hass.states.async_set(station, "600", {"unit_of_measurement": "W/m²"})
    hass.config_entries.async_update_entry(
        forecast_plant, options={**forecast_plant.options, CONF_STATION: station}
    )
    await hass.async_block_till_done(wait_background_tasks=True)
    client = await hass_ws_client(hass)
    reply = (await _ask(client, "page"))["result"]
    assert reply["forecast"] == {"source": "open_meteo", "age": 0}
    assert reply["station"] == {"reports": True}
    assert "my_village" not in str(reply) and str(LATITUDE) not in str(reply)


async def test_the_days_behind_the_hit_rate(
    hass: HomeAssistant,
    forecast_plant: MockConfigEntry,  # noqa: F811
    hass_ws_client: WebSocketGenerator,
    hass_read_only_access_token: str,
) -> None:
    coordinator = forecast_plant.runtime_data.coordinator
    coordinator.scorecard.restore(history(3, [0.8, 1.0, 1.0]))
    client = await hass_ws_client(hass, hass_read_only_access_token)
    score = (await _ask(client, "score"))["result"]
    assert [d["left_out"] for d in score["days"]] == [None] * 3
    # Three surfaces with 10 kWh each.
    assert [d["forecast"] for d in score["days"]] == [30] * 3
    assert sorted(d["measured"] for d in score["days"]) == [24, 30, 30]
    assert score["error"] == pytest.approx(6 / 84, abs=0.001)
    assert score["bias"] == pytest.approx(6 / 84, abs=0.001)


# --- Panels that need somebody -----------------------------------------------

TODAY = date(2026, 6, 21)
NOTHING = {"surface": "roof", "panel": "1.3", "kind": "nothing", "loss": None}
WEAK = {"surface": "roof", "panel": "1.2", "kind": "weak", "days": None}


def _measure(entry: MockConfigEntry, *ago: int, **wh: int) -> None:
    """Energies of these days: 1 kWh per panel, or what ``wh`` says by number."""
    panels = {p: wh.get(f"p{n}", 1000) for n, p in enumerate(PANELS, start=1)}
    kept = entry.runtime_data.history
    for day in ago:
        when = (TODAY - timedelta(days=day)).isoformat()
        kept.days.measure(when, panels, TODAY.isoformat())
    # As after a reading, so that a reload finds them.
    kept._async_schedule_save()


async def _attention(client) -> tuple[list[dict], int, int]:
    page = (await _ask(client, "page"))["result"]
    return page["needs"], page["compared"], page["total"]


async def _weaken(entry: MockConfigEntry, panel: str) -> None:
    coordinator = entry.runtime_data.coordinator
    coordinator.plant.monitor.restore({"streak": {panel: 3}, "loss": {panel: 0.8}})
    await coordinator.async_refresh()


async def _later(client, entry: MockConfigEntry, panel: str = "1.3", **other) -> dict:
    where = {"entry_id": entry.entry_id, "surface": "roof", "panel": panel}
    return await _ask(client, "attention/later", **{**where, **other})


async def test_everybody_sees_which_panels_need_somebody(
    hass: HomeAssistant,
    sunny_plant: MockConfigEntry,
    hass_ws_client: WebSocketGenerator,
    hass_read_only_access_token: str,
) -> None:
    client = await hass_ws_client(hass, hass_read_only_access_token)
    _measure(sunny_plant, 1, 2, p3=0)
    assert await _attention(client) == ([], 0, 4)
    _measure(sunny_plant, 3, p3=0)
    assert await _attention(client) == ([{**NOTHING, "days": 3}], 4, 4)

    # By the sensor and by the list: the same panel, and the sensor as before.
    await _weaken(sunny_plant, PANELS[1])
    needs, *_ = await _attention(client)
    assert needs == [{**NOTHING, "days": 3}, {**WEAK, "loss": 0.8}]
    weak = hass.states.get("binary_sensor.roof_weak_panel")
    assert (weak.state, weak.attributes["panels"]) == ("on", ["1.2"])


async def test_nobody_has_delivered_nothing_while_days_are_still_to_be_read(
    hass: HomeAssistant,
    sunny_plant: MockConfigEntry,
    hass_ws_client: WebSocketGenerator,
) -> None:
    """After a pause the days are read from the oldest to the newest."""
    client = await hass_ws_client(hass)
    _measure(sunny_plant, 10, 11, 12, p3=0)
    assert await _attention(client) == ([], 0, 4)
    _measure(sunny_plant, 9, 8, 7, 6, 5, 4, 3, 2)
    assert await _attention(client) == ([], 0, 4)
    _measure(sunny_plant, 1)
    assert await _attention(client) == ([], 4, 4)


async def test_the_list_stays_until_the_statistics_of_the_night_are_there(
    hass: HomeAssistant,
    sunny_plant: MockConfigEntry,
    hass_ws_client: WebSocketGenerator,
    freezer: FrozenDateTimeFactory,
) -> None:
    """The day changes at local midnight, 23:00 UTC in London in June."""
    await hass.config.async_set_time_zone("Europe/London")
    client = await hass_ws_client(hass)
    _measure(sunny_plant, 1, 2, 3, p3=0)
    listed = [{**NOTHING, "days": 3}]
    freezer.move_to(datetime(2026, 6, 21, 23, 29, tzinfo=UTC))
    assert await _attention(client) == (listed, 4, 4)
    freezer.move_to(datetime(2026, 6, 21, 23, 30, tzinfo=UTC))
    assert await _attention(client) == ([], 0, 4)
    _measure(sunny_plant, 0, p3=0)
    assert await _attention(client) == ([{**NOTHING, "days": 4}], 4, 4)


async def test_a_removed_panel_is_not_listed(
    hass: HomeAssistant,
    sunny_plant: MockConfigEntry,
    hass_ws_client: WebSocketGenerator,
) -> None:
    client = await hass_ws_client(hass)
    _measure(sunny_plant, 1, 2, 3, p3=0)
    roof = sunny_plant.subentries["roof"]
    panels = [
        # A new sensor does not make another panel of it.
        {**p, "entity_id": "sensor.other"} if p["id"] == PANELS[0] else p
        for p in roof.data["panels"]
        if p["id"] != PANELS[2]
    ]
    with patch.object(hass.config_entries, "async_reload"):
        hass.config_entries.async_update_subentry(
            sunny_plant, roof, data={**roof.data, "panels": panels}
        )
        await hass.async_block_till_done()
        # The reload may still wait for another one.
        assert await _attention(client) == ([], 3, 3)
    assert await hass.config_entries.async_reload(sunny_plant.entry_id)
    await hass.async_block_till_done()
    assert await _attention(client) == ([], 3, 3)


async def test_later_hides_a_panel_for_seven_local_days(
    hass: HomeAssistant,
    sunny_plant: MockConfigEntry,
    hass_ws_client: WebSocketGenerator,
    hass_storage: dict[str, Any],
    freezer: FrozenDateTimeFactory,
) -> None:
    await hass.config.async_set_time_zone("Europe/London")
    client, other = await hass_ws_client(hass), await hass_ws_client(hass)
    _measure(sunny_plant, 1, 2, 3, p3=0)
    await _weaken(sunny_plant, PANELS[1])
    assert (await _ask(other, "changes"))["success"]

    assert (await _later(client, sunny_plant))["result"] == {"until": "2026-06-28"}
    # At once: on disk, in the list and in every open window.
    data = hass_storage[f"{DOMAIN}.{sunny_plant.entry_id}"]["data"]
    assert data["set_aside"] == {PANELS[2]: "2026-06-21"}
    assert (await other.receive_json())["type"] == "event"
    assert await _attention(client) == ([{**WEAK, "loss": 0.8}], 3, 4)

    assert await hass.config_entries.async_reload(sunny_plant.entry_id)
    await hass.async_block_till_done()
    assert await _attention(client) == ([{**WEAK, "loss": 0.8}], 3, 4)

    _measure(sunny_plant, *range(0, -7, -1), p3=0)
    # A minute before and after the local midnight of the seventh day.
    freezer.move_to(datetime(2026, 6, 27, 22, 59, tzinfo=UTC))
    assert await _attention(client) == ([{**WEAK, "loss": 0.8}], 3, 4)
    freezer.move_to(datetime(2026, 6, 27, 23, 1, tzinfo=UTC))
    needs, *counts = await _attention(client)
    assert needs[0].items() >= NOTHING.items()
    assert (len(needs), counts) == (2, [4, 4])


async def test_later_does_not_hide_the_weak_panel_from_its_sensor(
    hass: HomeAssistant,
    sunny_plant: MockConfigEntry,
    hass_ws_client: WebSocketGenerator,
) -> None:
    client = await hass_ws_client(hass)
    await _weaken(sunny_plant, PANELS[1])
    before = hass.states.get("binary_sensor.roof_weak_panel")
    assert (await _later(client, sunny_plant, "1.2"))["success"]
    assert await _attention(client) == ([], 0, 4)
    await sunny_plant.runtime_data.coordinator.async_refresh()
    after = hass.states.get("binary_sensor.roof_weak_panel")
    assert (after.state, after.attributes) == (before.state, before.attributes)


@pytest.mark.parametrize(
    "wrong",
    [
        {"entry_id": "other"},
        {"surface": "shed"},
        {"panel": "9.9"},
        {"surface": "back", "panel": "1.1"},
    ],
)
async def test_later_needs_a_panel_that_exists(
    hass: HomeAssistant,
    sunny_plant: MockConfigEntry,
    hass_ws_client: WebSocketGenerator,
    wrong: dict[str, str],
) -> None:
    client = await hass_ws_client(hass)
    reply = await _later(client, sunny_plant, **wrong)
    assert reply["error"]["code"] == "not_found"
    assert sunny_plant.runtime_data.coordinator.set_aside == {}


async def test_only_administrators_set_a_panel_aside(
    hass: HomeAssistant,
    sunny_plant: MockConfigEntry,
    hass_ws_client: WebSocketGenerator,
    hass_read_only_access_token: str,
) -> None:
    client = await hass_ws_client(hass, hass_read_only_access_token)
    _measure(sunny_plant, 1, 2, 3, p3=0)
    reply = await _later(client, sunny_plant)
    assert reply["error"]["code"] == "unauthorized"
    assert await _attention(client) == ([{**NOTHING, "days": 3}], 4, 4)


# --- The arrangement ---------------------------------------------------------


async def _store(client, entry: MockConfigEntry, arrangement: Any) -> dict:
    return await _ask(
        client, "arrangement/set", entry_id=entry.entry_id, arrangement=arrangement
    )


async def _stored(client) -> dict:
    return (await _ask(client, "layout"))["result"]["arrangement"]


async def test_the_arrangement_is_kept_by_id_and_survives_a_reload(
    hass: HomeAssistant,
    sunny_plant: MockConfigEntry,
    hass_ws_client: WebSocketGenerator,
) -> None:
    client = await hass_ws_client(hass)
    assert await _stored(client) == {}
    reply = await _store(
        client,
        sunny_plant,
        {
            "rotate": 90,
            "surfaces": {"Roof": {"mirror": True, "panels": {"1.1": [2, 1]}}},
            "obstacles": [CHIMNEY],
        },
    )
    expected = {
        "rotate": 90,
        "surfaces": {"roof": {"mirror": True, "panels": {"1.1": [2, 1]}}},
        "obstacles": [{**CHIMNEY, "surface": "back"}],
    }
    assert reply["result"] == expected

    assert await hass.config_entries.async_reload(sunny_plant.entry_id)
    await hass.async_block_till_done()
    assert await _stored(client) == expected

    assert (await _store(client, sunny_plant, {}))["result"] == {}
    assert await hass.config_entries.async_reload(sunny_plant.entry_id)
    await hass.async_block_till_done()
    assert await _stored(client) == {}


async def test_the_arrangement_forgets_what_is_gone(
    hass: HomeAssistant,
    sunny_plant: MockConfigEntry,
    hass_ws_client: WebSocketGenerator,
) -> None:
    client = await hass_ws_client(hass)
    await _store(
        client,
        sunny_plant,
        {
            "surfaces": {
                "roof": {"panels": {"1.1": [2, 1], "9.9": [3, 1]}},
                "back": {"upright": True},
            },
            "obstacles": [CHIMNEY],
        },
    )
    hass.config_entries.async_remove_subentry(sunny_plant, "back")
    await hass.async_block_till_done()
    assert await _stored(client) == {"surfaces": {"roof": {"panels": {"1.1": [2, 1]}}}}


@pytest.mark.parametrize(
    "arrangement",
    [
        {"rotate": 45},
        {"rotate": True},
        {"title": "Mine"},
        {"surfaces": {"roof": {"columns": 0}}},
        {"surfaces": {"roof": {"panels": {"1.1": [1]}}}},
        {"surfaces": {"roof": {"move": [1e9, 0]}}},
        {"obstacles": [{**CHIMNEY, "type": "tree"}]},
        {"obstacles": [{**CHIMNEY, "width": 0}]},
        {"obstacles": [CHIMNEY] * 101},
        {"hidden_facades": "south"},
        {"hidden_facades": [["south"]]},
        [],
    ],
)
async def test_nonsense_is_not_stored(
    hass: HomeAssistant,
    sunny_plant: MockConfigEntry,
    hass_ws_client: WebSocketGenerator,
    arrangement: Any,
) -> None:
    client = await hass_ws_client(hass)
    reply = await _store(client, sunny_plant, arrangement)
    assert reply["error"]["code"] == "invalid_format"
    assert await _stored(client) == {}


async def test_a_draft_may_still_have_what_is_gone(
    hass: HomeAssistant,
    sunny_plant: MockConfigEntry,
    hass_ws_client: WebSocketGenerator,
) -> None:
    """Somebody removed a surface while another window was arranging it."""
    surface = next(s for s in SUBENTRIES if s["subentry_id"] == "back")
    shed = ConfigSubentry(
        data=MappingProxyType(dict(surface["data"])),
        subentry_type=surface["subentry_type"],
        title="Shed",
        unique_id=None,
    )
    hass.config_entries.async_add_subentry(sunny_plant, shed)
    await hass.async_block_till_done()
    hass.config_entries.async_remove_subentry(sunny_plant, shed.subentry_id)
    await hass.async_block_till_done()

    client = await hass_ws_client(hass)
    reply = await _store(
        client,
        sunny_plant,
        {
            "surfaces": {shed.subentry_id: {"columns": 2}, "roof": {"mirror": True}},
            "obstacles": [{**CHIMNEY, "surface": shed.subentry_id}, CHIMNEY],
        },
    )
    expected = {
        "surfaces": {"roof": {"mirror": True}},
        "obstacles": [{**CHIMNEY, "surface": "back"}],
    }
    assert reply["result"] == expected
    assert await _stored(client) == expected


async def test_an_unknown_surface_is_refused(
    hass: HomeAssistant,
    sunny_plant: MockConfigEntry,
    hass_ws_client: WebSocketGenerator,
) -> None:
    client = await hass_ws_client(hass)
    reply = await _store(client, sunny_plant, {"surfaces": {"Shed": {"columns": 2}}})
    assert reply["error"]["code"] == "not_found"
    assert await _stored(client) == {}


async def test_only_administrators_arrange(
    hass: HomeAssistant,
    sunny_plant: MockConfigEntry,
    hass_ws_client: WebSocketGenerator,
    hass_read_only_access_token: str,
) -> None:
    client = await hass_ws_client(hass, hass_read_only_access_token)
    reply = await _store(client, sunny_plant, {"rotate": 90})
    assert reply["error"]["code"] == "unauthorized"
    assert await _stored(client) == {}


async def test_the_arrangement_goes_with_the_entry(
    hass: HomeAssistant,
    sunny_plant: MockConfigEntry,
    hass_ws_client: WebSocketGenerator,
    hass_storage: dict[str, Any],
) -> None:
    client = await hass_ws_client(hass)
    await _store(client, sunny_plant, {"rotate": 90})
    key = f"{DOMAIN}.{sunny_plant.entry_id}.arrangement"
    assert hass_storage[key]["data"] == {"rotate": 90}
    await hass.config_entries.async_remove(sunny_plant.entry_id)
    await hass.async_block_till_done()
    assert key not in hass_storage


ROOF_OK = {"mirror": True, "panels": {"1.1": [2, 1]}}
BACK_CHIMNEY = {**CHIMNEY, "surface": "back"}


@pytest.mark.parametrize(
    ("stored", "read"),
    [
        ({"rotate": "sideways"}, {}),
        (["rotate", 90], {}),
        # Left by a newer version.
        ({"rotate": 90, "seasons": {"winter": 1}}, {"rotate": 90}),
        (
            {"rotate": 90, "surfaces": {"roof": {**ROOF_OK, "glow": "red"}}},
            {"rotate": 90, "surfaces": {"roof": ROOF_OK}},
        ),
        (
            {"obstacles": [{**BACK_CHIMNEY, "height_m": 2}]},
            {"obstacles": [BACK_CHIMNEY]},
        ),
        # One part is damaged: everything beside it stays.
        (
            {"rotate": "sideways", "obstacles": [BACK_CHIMNEY]},
            {"obstacles": [BACK_CHIMNEY]},
        ),
        (
            {"surfaces": {"roof": ROOF_OK, "back": "wide"}},
            {"surfaces": {"roof": ROOF_OK}},
        ),
        (
            {
                "surfaces": {
                    "roof": {
                        "columns": 0,
                        "mirror": True,
                        "move": [1, "far"],
                        "panels": {"1.1": [2, 1], "1.2": [1], "1.3": [1, "x"]},
                    }
                }
            },
            {"surfaces": {"roof": ROOF_OK}},
        ),
        (
            {
                "obstacles": [
                    {**BACK_CHIMNEY, "type": "tree"},
                    BACK_CHIMNEY,
                    {k: v for k, v in BACK_CHIMNEY.items() if k != "width"},
                    7,
                ]
            },
            {"obstacles": [BACK_CHIMNEY]},
        ),
        ({"hidden_facades": ["south", ["north"]]}, {"hidden_facades": ["south"]}),
    ],
)
async def test_what_cannot_be_read_is_left_out_and_nothing_else(
    hass: HomeAssistant,
    sunny_plant: MockConfigEntry,
    hass_ws_client: WebSocketGenerator,
    hass_storage: dict[str, Any],
    caplog: pytest.LogCaptureFixture,
    stored: Any,
    read: dict,
) -> None:
    """The file keeps it all until somebody saves, for a newer version."""
    key = f"{DOMAIN}.{sunny_plant.entry_id}.arrangement"
    await Store(hass, 1, key).async_save(stored)
    assert await hass.config_entries.async_reload(sunny_plant.entry_id)
    await hass.async_block_till_done()
    client = await hass_ws_client(hass)
    assert await _stored(client) == read
    assert "not readable and left out" in caplog.text
    assert hass_storage[key]["data"] == stored

    assert (await _store(client, sunny_plant, read))["success"]
    assert hass_storage.get(key, {"data": {}})["data"] == read


async def test_a_readable_arrangement_needs_no_warning(
    hass: HomeAssistant, sunny_plant: MockConfigEntry, caplog: pytest.LogCaptureFixture
) -> None:
    key = f"{DOMAIN}.{sunny_plant.entry_id}.arrangement"
    await Store(hass, 1, key).async_save({"surfaces": {"roof": ROOF_OK}})
    assert await hass.config_entries.async_reload(sunny_plant.entry_id)
    await hass.async_block_till_done()
    assert "arrangement" not in "".join(
        r.message for r in caplog.records if r.levelname == "WARNING"
    )


async def test_hidden_facades_are_kept_by_id_as_long_as_they_exist(
    hass: HomeAssistant,
    sunny_plant: MockConfigEntry,
    hass_ws_client: WebSocketGenerator,
) -> None:
    client = await hass_ws_client(hass)
    reply = await _store(
        client,
        sunny_plant,
        {"hidden_facades": ["North windows", "south", "roof", "long gone"]},
    )
    assert reply["result"] == {"hidden_facades": ["south", "north"]}

    hass.config_entries.async_update_subentry(
        sunny_plant, sunny_plant.subentries["north"], title="Front door"
    )
    hass.config_entries.async_remove_subentry(sunny_plant, "south")
    await hass.async_block_till_done()
    assert await _stored(client) == {"hidden_facades": ["north"]}


# --- Facades, with the requests of facades.js --------------------------------

FLOW = "/api/config/config_entries/subentries/flow"


async def test_a_facade_is_added_changed_and_removed_from_the_page(
    hass: HomeAssistant,
    sunny_plant: MockConfigEntry,
    hass_client: ClientSessionGenerator,
    hass_ws_client: WebSocketGenerator,
) -> None:
    http, client = await hass_client(), await hass_ws_client(hass)

    async def send(path: str, data: dict) -> tuple[int, dict]:
        response = await http.post(path, json=data)
        answer = await response.json()
        await hass.async_block_till_done()
        return response.status, answer

    async def facades() -> dict[str, dict]:
        layout = (await _ask(client, "layout"))["result"]
        return {f["name"]: f for f in layout["facades"]}

    handler = [sunny_plant.entry_id, "facade"]
    _, form = await send(FLOW, {"handler": handler})
    assert form["type"] == "form"
    status, answer = await send(
        f"{FLOW}/{form['flow_id']}", {"name": "East", "azimuth": 400, "tilt": 90}
    )
    assert (status, list(answer["errors"])) == (HTTPStatus.BAD_REQUEST, ["azimuth"])
    _, answer = await send(
        f"{FLOW}/{form['flow_id']}", {"name": "East", "azimuth": 90, "tilt": 90}
    )
    assert answer["type"] == "create_entry"
    east = (await facades())["East"]
    assert (east["azimuth"], east["tilt"]) == (90, 90)
    assert hass.states.get(east["irradiance"]) is not None

    _, form = await send(FLOW, {"handler": handler, "subentry_id": east["id"]})
    suggested = {f["name"]: f["description"] for f in form["data_schema"]}
    assert suggested["azimuth"] == {"suggested_value": 90}
    _, answer = await send(
        f"{FLOW}/{form['flow_id']}", {"name": "Door", "azimuth": 95, "tilt": 90}
    )
    assert (answer["type"], answer["reason"]) == ("abort", "reconfigure_successful")
    door = (await facades())["Door"]
    assert door == {**east, "name": "Door", "azimuth": 95}

    await client.send_json_auto_id(
        {
            "type": "config_entries/subentries/delete",
            "entry_id": sunny_plant.entry_id,
            "subentry_id": east["id"],
        }
    )
    assert (await client.receive_json())["success"]
    await hass.async_block_till_done()
    assert "Door" not in await facades()
    assert hass.states.get(east["irradiance"]) is None


async def test_only_administrators_change_facades(
    hass: HomeAssistant,
    sunny_plant: MockConfigEntry,
    hass_client: ClientSessionGenerator,
    hass_ws_client: WebSocketGenerator,
    hass_read_only_access_token: str,
) -> None:
    http = await hass_client(hass_read_only_access_token)
    handler = [sunny_plant.entry_id, "facade"]
    for data in ({"handler": handler}, {"handler": handler, "subentry_id": "south"}):
        response = await http.post(FLOW, json=data)
        assert response.status == HTTPStatus.UNAUTHORIZED

    client = await hass_ws_client(hass, hass_read_only_access_token)
    await client.send_json_auto_id(
        {
            "type": "config_entries/subentries/delete",
            "entry_id": sunny_plant.entry_id,
            "subentry_id": "south",
        }
    )
    assert (await client.receive_json())["error"]["code"] == "unauthorized"
    assert "south" in sunny_plant.subentries


# --- The switch on the page, with the requests of flow.js ---------------------

OPTIONS = "/api/config/config_entries/options/flow"


async def test_the_page_takes_itself_out_of_the_sidebar(
    hass: HomeAssistant,
    sunny_plant: MockConfigEntry,
    hass_client: ClientSessionGenerator,
    hass_read_only_access_token: str,
) -> None:
    """It sends back what the form was opened with, so nothing else changes."""
    await _switch(hass, sunny_plant, True)
    before = dict(sunny_plant.options)
    start = {"handler": sunny_plant.entry_id}
    reader = await hass_client(hass_read_only_access_token)
    assert (await reader.post(OPTIONS, json=start)).status == HTTPStatus.UNAUTHORIZED

    http = await hass_client()
    form = await (await http.post(OPTIONS, json=start)).json()
    given = {}
    for field in form["data_schema"]:
        suggested = (field.get("description") or {}).get("suggested_value")
        value = suggested if suggested is not None else field.get("default")
        if value is not None:
            given[field["name"]] = value
    assert given[CONF_SIDEBAR] is True
    response = await http.post(
        f"{OPTIONS}/{form['flow_id']}", json={**given, CONF_SIDEBAR: False}
    )
    assert (await response.json())["type"] == "create_entry"
    await hass.async_block_till_done()
    assert sunny_plant.options == {**before, CONF_SIDEBAR: False}
    assert _panel(hass) is None


def _given(form: dict[str, Any]) -> dict[str, Any]:
    """The values a form is opened with, as flow.js reads them."""
    values = {
        field["name"]: (field.get("description") or {}).get(
            "suggested_value", field.get("default")
        )
        for field in form["data_schema"]
    }
    return {name: value for name, value in values.items() if value is not None}


async def test_the_page_chooses_the_source_and_the_station(
    hass: HomeAssistant,
    sunny_plant: MockConfigEntry,
    hass_client: ClientSessionGenerator,
) -> None:
    """Both forms at once, read again without storing, and an error by its field."""
    http = await hass_client()

    async def send(path: str, data: dict[str, Any]) -> dict[str, Any]:
        return await (await http.post(f"{OPTIONS}{path}", json=data)).json()

    hass.states.async_set("weather.hill", "sunny")
    start = {"handler": sunny_plant.entry_id}
    form = await send("", start)
    second = await send(
        f"/{form['flow_id']}",
        {**_given(form), CONF_FORECAST_SOURCE: SOURCE_METEOSWISS},
    )
    assert (second["type"], second["step_id"]) == ("form", "meteoswiss")
    # Closed here, nothing is half stored.
    before = dict(sunny_plant.options)
    assert (await http.delete(f"{OPTIONS}/{form['flow_id']}")).status == HTTPStatus.OK
    await hass.async_block_till_done()
    assert sunny_plant.options == before

    form = await send("", start)
    values = {**_given(form), CONF_FORECAST_SOURCE: SOURCE_METEOSWISS}
    await send(f"/{form['flow_id']}", values)
    done = await send(f"/{form['flow_id']}", {CONF_WEATHER_ENTITY: "weather.hill"})
    assert done["type"] == "create_entry"
    await hass.async_block_till_done()
    stored = dict(sunny_plant.options)
    # A question of the form, not an option.
    assert values.pop(CHANGE_ENERGY) is False
    assert stored == {**values, CONF_WEATHER_ENTITY: "weather.hill"}

    # Reading: the second form knows the entity, and is never answered.
    form = await send("", start)
    second = await send(f"/{form['flow_id']}", _given(form))
    assert _given(second) == {CONF_WEATHER_ENTITY: "weather.hill"}
    await http.delete(f"{OPTIONS}/{form['flow_id']}")
    assert sunny_plant.options == stored
    assert not hass.config_entries.options.async_progress()

    hass.states.async_set("sensor.terrace", "8000", {"unit_of_measurement": "lx"})
    form = await send("", start)
    refused = await send(
        f"/{form['flow_id']}", {**_given(form), CONF_STATION: "sensor.terrace"}
    )
    assert refused["errors"] == {CONF_STATION: "station_unit"}
    assert sunny_plant.options == stored


ENERGY = {
    "grid_power_entity": "sensor.meter",
    "grid_positive": "buys",
    "battery_charging_entity": "sensor.battery_in",
    "battery_discharging_entity": "sensor.battery_out",
    "battery_capacity": 9.5,
    "buy_price": 0.25,
    "sell_price": 0.1,
    "plant_cost": 20000,
    "plant_since": "2025-05-01",
}


async def test_the_page_leaves_the_energy_as_it_is(
    hass: HomeAssistant,
    sunny_plant: MockConfigEntry,
    hass_client: ClientSessionGenerator,
) -> None:
    """The page walks through the forms as flow.js does, past those of ADR-0015."""
    http = await hass_client()
    hass.states.async_set("weather.hill", "sunny")
    hass.config_entries.async_update_entry(
        sunny_plant, options={**sunny_plant.options, CONF_ENERGY: ENERGY}
    )
    await hass.async_block_till_done()

    async def send(path: str, data: dict[str, Any]) -> dict[str, Any]:
        return await (await http.post(f"{OPTIONS}{path}", json=data)).json()

    async def save(
        values: dict[str, Any], later: dict[str, dict[str, Any]] | None = None
    ) -> list[str]:
        """Store like throughFlow, and return the forms it went through."""
        step = await send("", {"handler": sunny_plant.entry_id})
        steps = []
        while step["type"] == "form":
            steps.append(step["step_id"])
            step = await send(f"/{step['flow_id']}", {**_given(step), **values})
            assert not step.get("errors")
            values = (later or {}).get(step.get("step_id"), {})
        assert step["type"] == "create_entry"
        await hass.async_block_till_done()
        return steps

    async def read() -> dict[str, Any]:
        """Read like readOptions, which stores nothing and leaves nothing open."""
        before = dict(sunny_plant.options)
        step = await send("", {"handler": sunny_plant.entry_id})
        given = _given(step)
        if given.get(CONF_FORECAST_SOURCE) == SOURCE_METEOSWISS:
            step = await send(f"/{step['flow_id']}", given)
            assert step["step_id"] == "meteoswiss"
            given = {**_given(step), **given}
        await http.delete(f"{OPTIONS}/{step['flow_id']}")
        await hass.async_block_till_done()
        assert sunny_plant.options == before
        assert not hass.config_entries.options.async_progress()
        return given

    def energy() -> dict[str, Any]:
        """The settings as stored; they have to have arrived in the plant too."""
        assert CHANGE_ENERGY not in sunny_plant.options
        assert sunny_plant.runtime_data.energy.sensors.grid.one == "sensor.meter"
        return sunny_plant.options[CONF_ENERGY]

    # With one form.
    assert CONF_WEATHER_ENTITY not in await read()
    assert await save({CONF_SIDEBAR: False}) == ["init"]
    assert (await read())[CONF_SIDEBAR] is False
    assert energy() == ENERGY

    # To MeteoSwiss, which has a second one, and another option with it.
    place = {CONF_WEATHER_ENTITY: "weather.hill"}
    assert await save(
        {CONF_FORECAST_SOURCE: SOURCE_METEOSWISS}, {"meteoswiss": place}
    ) == ["init", "meteoswiss"]
    assert (await read()).items() >= place.items()
    assert energy() == ENERGY
    assert await save({CONF_NO_HUMOUR: True}) == ["init", "meteoswiss"]
    assert (await read()).items() >= {**place, CONF_NO_HUMOUR: True}.items()
    assert energy() == ENERGY

    # Through all of them, where each is sent back as it was opened.
    everything = ["init", "house_grid", "battery", "check", "prices", "meteoswiss"]
    assert await save({CHANGE_ENERGY: True}) == everything
    assert energy() == ENERGY
    assert await save({CHANGE_ENERGY: True}, {"prices": {"buy_price": 0.3}}) == (
        everything
    )
    assert energy() == {**ENERGY, "buy_price": 0.3}
    assert sunny_plant.options[CONF_WEATHER_ENTITY] == "weather.hill"

    # And back to a source without a second form.
    assert await save({CONF_FORECAST_SOURCE: "open_meteo"}) == ["init"]
    assert CONF_WEATHER_ENTITY not in sunny_plant.options
    assert energy() == {**ENERGY, "buy_price": 0.3}
