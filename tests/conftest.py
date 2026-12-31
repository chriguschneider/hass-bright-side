"""Shared pytest fixtures.

``enable_custom_integrations`` (autouse) makes every test that requests the
``hass`` fixture load the custom component from the repo tree. Tests that
do not use ``hass`` (pure-Python and metadata tests) are unaffected.

The integration reads other entities instead of a service, so there is no
upstream to mock: tests set states of invented sensors (``synthetic.py``).
"""

from __future__ import annotations

from collections.abc import Mapping
from datetime import datetime

import pytest
from freezegun.api import FrozenDateTimeFactory
from homeassistant.config_entries import ConfigSubentryDataWithId
from homeassistant.core import HomeAssistant
from pytest_homeassistant_custom_component.common import MockConfigEntry

from custom_components.bright_side.const import DOMAIN
from custom_components.bright_side.engine.plant import Surface

from .synthetic import AMBIENT, LATITUDE, LONGITUDE, NOON, power, sun

PANELS = tuple(f"sensor.roof_panel_1_{n}_power" for n in range(1, 5))
ROOF = Surface(id="roof", azimuth=180, tilt=35, peak_power=1600, panels=PANELS)
BACK = Surface(id="back", azimuth=0, tilt=35, peak_power=2000)
WALL = Surface(id="wall", azimuth=180, tilt=90, peak_power=1000)


@pytest.fixture(autouse=True)
def auto_enable_custom_integrations(enable_custom_integrations):
    """Load custom_components/ from this repo in every hass test."""
    return


def surface_data(surface: Surface, **extra) -> dict:
    """Subentry data as the surface form stores it."""
    return {
        "azimuth": surface.azimuth,
        "tilt": surface.tilt,
        "peak_power": surface.peak_power,
        "efficiency": 90,
        "used_for_light": True,
        **extra,
    }


# As the version before panel ids stored it (minor version 1): every set-up
# test also runs the migration, and the unique IDs in test_panels.py prove it
# keeps them.
SUBENTRIES = [
    ConfigSubentryDataWithId(
        subentry_id="roof",
        subentry_type="surface",
        title="Roof",
        unique_id=None,
        data=surface_data(ROOF, panel_entities=list(PANELS), horizon="0 5\n180 2"),
    ),
    ConfigSubentryDataWithId(
        subentry_id="back",
        subentry_type="surface",
        title="Back roof",
        unique_id=None,
        data=surface_data(BACK, power_entity="sensor.back_power"),
    ),
    ConfigSubentryDataWithId(
        subentry_id="wall",
        subentry_type="surface",
        title="Wall",
        unique_id=None,
        data=surface_data(WALL, power_entity="sensor.wall_power"),
    ),
    ConfigSubentryDataWithId(
        subentry_id="south",
        subentry_type="facade",
        title="South windows",
        unique_id=None,
        data={"azimuth": 180, "tilt": 90},
    ),
    ConfigSubentryDataWithId(
        subentry_id="north",
        subentry_type="facade",
        title="North windows",
        unique_id=None,
        data={"azimuth": 0, "tilt": 90},
    ),
]


@pytest.fixture
def config_entry(hass: HomeAssistant) -> MockConfigEntry:
    """A plant with three surfaces and two facades, added but not set up."""
    hass.config.latitude, hass.config.longitude = LATITUDE, LONGITUDE
    entry = MockConfigEntry(
        domain=DOMAIN,
        # The minute of the hourly forecast request follows from this id. With
        # a random one, every run would test a different timing.
        entry_id="greenwich",
        title="Bright Side",
        data={},
        options={"temperature_entity": "sensor.outside"},
        subentries_data=SUBENTRIES,
    )
    entry.add_to_hass(hass)
    return entry


def shine(
    hass: HomeAssistant,
    when: datetime,
    dni: float,
    dhi: float,
    shaded: Mapping[str, float] | None = None,
) -> None:
    """Let the invented sensors report what this light would deliver."""
    where, watt = sun(when), {"unit_of_measurement": "W"}
    hass.states.async_set("sensor.outside", str(AMBIENT), {"unit_of_measurement": "°C"})
    for panel in PANELS:
        reach = (shaded or {}).get(panel, 1.0)
        value = power(ROOF, where, dni, dhi, reach, peak=400)
        hass.states.async_set(panel, f"{value:.2f}", watt)
    hass.states.async_set("sensor.back_power", f"{power(BACK, where, dni, dhi)}", watt)
    # One sensor in kW, as many inverters report it.
    hass.states.async_set(
        "sensor.wall_power",
        f"{power(WALL, where, dni, dhi) / 1000}",
        {"unit_of_measurement": "kW"},
    )


@pytest.fixture
async def sunny_plant(
    hass: HomeAssistant, config_entry: MockConfigEntry, freezer: FrozenDateTimeFactory
) -> MockConfigEntry:
    """The plant on a sunny midsummer noon, set up."""
    freezer.move_to(NOON)
    shine(hass, NOON, 700, 90)
    assert await hass.config_entries.async_setup(config_entry.entry_id)
    await hass.async_block_till_done()
    return config_entry
