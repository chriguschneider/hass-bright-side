"""Data update coordinator for Solar Twin.

One coordinator per config entry reads the configured sensors, runs the
calculation core and keeps what must survive a restart: the learned shading,
today's sunshine, the shading thresholds and the running shading demand.
"""

from __future__ import annotations

import logging
import math
from dataclasses import dataclass, field
from datetime import datetime, timedelta
from typing import Any

from homeassistant.config_entries import ConfigEntry
from homeassistant.const import (
    ATTR_UNIT_OF_MEASUREMENT,
    STATE_UNAVAILABLE,
    STATE_UNKNOWN,
    UnitOfPower,
    UnitOfTemperature,
)
from homeassistant.core import Event, EventStateChangedData, HomeAssistant, callback
from homeassistant.helpers.debounce import Debouncer
from homeassistant.helpers.event import async_track_state_change_event
from homeassistant.helpers.storage import Store
from homeassistant.helpers.update_coordinator import DataUpdateCoordinator
from homeassistant.util import dt as dt_util
from homeassistant.util.unit_conversion import PowerConverter, TemperatureConverter

from .const import (
    CONF_AZIMUTH,
    CONF_BATTERY_SOC,
    CONF_EFFICIENCY,
    CONF_HORIZON,
    CONF_INVERTER_OUTPUT,
    CONF_PANELS,
    CONF_PEAK_POWER,
    CONF_POWER,
    CONF_PV_INPUT,
    CONF_SEASON,
    CONF_SUMMER_STATES,
    CONF_TEMPERATURE,
    CONF_TILT,
    CONF_UPDATE_INTERVAL,
    CONF_USED_FOR_LIGHT,
    CURTAILED_MATCH,
    CURTAILED_MIN_INPUT,
    CURTAILED_SOC,
    DEFAULT_THRESHOLD_SUMMER,
    DEFAULT_THRESHOLD_WINTER,
    DEFAULT_UPDATE_INTERVAL,
    DOMAIN,
    SUBENTRY_FACADE,
    SUBENTRY_SURFACE,
    SUNSHINE_DNI,
)
from .engine.demand import shading_demand
from .engine.horizon import parse_horizon
from .engine.plant import Facade, Plant, PlantState, Readings, Surface
from .engine.shading import ShadingMap
from .engine.sun import sun_position

_LOGGER = logging.getLogger(__name__)

STORAGE_VERSION = 1
_SAVE_INTERVAL = timedelta(minutes=15)
# A burst of optimizer updates arrives over a few seconds; calculate once.
_BURST_COOLDOWN = 5
# Longer gaps (a restart) are not counted as sunshine.
_MAX_SUNSHINE_STEP = timedelta(minutes=20)

THRESHOLD_SUMMER = "summer"
THRESHOLD_WINTER = "winter"


@dataclass
class TwinData:
    """The result of one update."""

    plant: PlantState
    curtailed: bool
    sunshine: bool
    sunshine_today: timedelta
    threshold: float
    demand: dict[str, bool] = field(default_factory=dict)


@dataclass
class IntegrationData:
    """Everything a loaded entry needs, stored on ``entry.runtime_data``."""

    coordinator: IntegrationCoordinator


type IntegrationConfigEntry = ConfigEntry[IntegrationData]


def build_plant(
    entry: IntegrationConfigEntry, shading: dict[str, ShadingMap] | None = None
) -> Plant:
    """Translate the subentries of a config entry into the calculation core."""
    surfaces: list[Surface] = []
    facades: list[Facade] = []
    for subentry in entry.subentries.values():
        data = subentry.data
        if subentry.subentry_type == SUBENTRY_SURFACE:
            surfaces.append(
                Surface(
                    id=subentry.subentry_id,
                    azimuth=data[CONF_AZIMUTH],
                    tilt=data[CONF_TILT],
                    peak_power=data[CONF_PEAK_POWER],
                    efficiency=data[CONF_EFFICIENCY] / 100,
                    horizon=parse_horizon(data.get(CONF_HORIZON)),
                    panels=tuple(data.get(CONF_PANELS, ())),
                    used_for_light=data[CONF_USED_FOR_LIGHT],
                )
            )
        elif subentry.subentry_type == SUBENTRY_FACADE:
            facades.append(
                Facade(
                    id=subentry.subentry_id,
                    azimuth=data[CONF_AZIMUTH],
                    tilt=data[CONF_TILT],
                )
            )
    return Plant(surfaces, facades, shading)


def storage(hass: HomeAssistant, entry_id: str) -> Store[dict[str, Any]]:
    """Return the store of an entry."""
    return Store(hass, STORAGE_VERSION, f"{DOMAIN}.{entry_id}")


class IntegrationCoordinator(DataUpdateCoordinator[TwinData]):
    """Run the digital twin for one config entry."""

    config_entry: IntegrationConfigEntry

    def __init__(self, hass: HomeAssistant, entry: IntegrationConfigEntry) -> None:
        minutes = entry.options.get(CONF_UPDATE_INTERVAL, DEFAULT_UPDATE_INTERVAL)
        super().__init__(
            hass,
            _LOGGER,
            config_entry=entry,
            name=DOMAIN,
            update_interval=timedelta(minutes=minutes),
            request_refresh_debouncer=Debouncer(
                hass, _LOGGER, cooldown=_BURST_COOLDOWN, immediate=False
            ),
        )
        self.plant = Plant([])
        self.thresholds: dict[str, float] = {
            THRESHOLD_SUMMER: DEFAULT_THRESHOLD_SUMMER,
            THRESHOLD_WINTER: DEFAULT_THRESHOLD_WINTER,
        }
        self._store = storage(hass, entry.entry_id)
        self._demand: dict[str, bool] = {}
        self._sunshine = False
        self._sunshine_today = timedelta()
        self._sunshine_day = ""
        self._last_update: datetime | None = None
        self._save_due: datetime | None = None

    async def _async_setup(self) -> None:
        """Restore what was learned and start listening to the sensors."""
        saved = await self._store.async_load() or {}
        self.thresholds.update(saved.get("thresholds", {}))
        self._demand = dict(saved.get("demand", {}))
        self._sunshine_day = saved.get("sunshine_day", "")
        self._sunshine_today = timedelta(seconds=saved.get("sunshine_seconds", 0))
        self.plant = build_plant(
            self.config_entry,
            {
                panel: ShadingMap.from_dict(bins)
                for panel, bins in saved.get("shading", {}).items()
            },
        )
        self.config_entry.async_on_unload(
            async_track_state_change_event(
                self.hass, self._power_entities(), self._async_source_changed
            )
        )

    def _power_entities(self) -> list[str]:
        entities: set[str] = set()
        for subentry in self.config_entry.subentries.values():
            entities.update(subentry.data.get(CONF_PANELS, ()))
            if power := subentry.data.get(CONF_POWER):
                entities.add(power)
        return sorted(entities)

    async def _async_source_changed(self, event: Event[EventStateChangedData]) -> None:
        await self.async_request_refresh()

    async def _async_update_data(self) -> TwinData:
        now = dt_util.utcnow()
        day = dt_util.as_local(now).date().isoformat()
        config = self.hass.config
        sun = sun_position(now, config.latitude, config.longitude)
        curtailed = self._curtailed()
        state = self.plant.evaluate(sun, self._readings(curtailed), day)

        self._count_sunshine(now, day)
        self._sunshine = bool(state.light and state.light.dni > SUNSHINE_DNI)
        threshold = self._threshold(dt_util.as_local(now))
        self._demand = {
            facade.id: shading_demand(
                state.facades.get(facade.id),
                threshold,
                self._demand.get(facade.id, False),
            )
            for facade in self.plant.facades
        }
        self._schedule_save(now)
        return TwinData(
            plant=state,
            curtailed=curtailed,
            sunshine=self._sunshine,
            sunshine_today=self._sunshine_today,
            threshold=threshold,
            demand=dict(self._demand),
        )

    def _count_sunshine(self, now: datetime, day: str) -> None:
        """Add the time since the last update if the sun was shining then."""
        if day != self._sunshine_day:
            self._sunshine_day, self._sunshine_today = day, timedelta()
        elif self._sunshine and self._last_update is not None:
            step = now - self._last_update
            if step <= _MAX_SUNSHINE_STEP:
                self._sunshine_today += step
        self._last_update = now

    def _number(self, entity_id: str | None) -> tuple[float, str | None] | None:
        """Return a sensor's value and unit, None when it has nothing to say."""
        if not entity_id or not (state := self.hass.states.get(entity_id)):
            return None
        if state.state in (STATE_UNKNOWN, STATE_UNAVAILABLE):
            return None
        try:
            value = float(state.state)
        except ValueError:
            return None
        if not math.isfinite(value):
            return None
        return value, state.attributes.get(ATTR_UNIT_OF_MEASUREMENT)

    def _power(self, entity_id: str | None) -> float | None:
        if (number := self._number(entity_id)) is None:
            return None
        value, unit = number
        if unit in PowerConverter.VALID_UNITS:
            return PowerConverter.convert(value, unit, UnitOfPower.WATT)
        return value

    def _readings(self, curtailed: bool) -> Readings:
        surfaces: dict[str, float | None] = {}
        panels: dict[str, float | None] = {}
        for subentry in self.config_entry.subentries.values():
            if subentry.subentry_type != SUBENTRY_SURFACE:
                continue
            surfaces[subentry.subentry_id] = self._power(subentry.data.get(CONF_POWER))
            for panel in subentry.data.get(CONF_PANELS, ()):
                panels[panel] = self._power(panel)
        ambient = None
        if number := self._number(self.config_entry.options.get(CONF_TEMPERATURE)):
            ambient, unit = number
            if unit in TemperatureConverter.VALID_UNITS:
                ambient = TemperatureConverter.convert(
                    ambient, unit, UnitOfTemperature.CELSIUS
                )
        return Readings(
            surfaces=surfaces, panels=panels, ambient=ambient, curtailed=curtailed
        )

    @property
    def watches_curtailment(self) -> bool:
        """True when all three sensors for the check are configured."""
        options = self.config_entry.options
        return all(
            options.get(key)
            for key in (CONF_BATTERY_SOC, CONF_PV_INPUT, CONF_INVERTER_OUTPUT)
        )

    def _curtailed(self) -> bool:
        if not self.watches_curtailment:
            return False
        options = self.config_entry.options
        soc = self._number(options[CONF_BATTERY_SOC])
        pv_input = self._power(options[CONF_PV_INPUT])
        output = self._power(options[CONF_INVERTER_OUTPUT])
        if soc is None or pv_input is None or output is None:
            return False
        return (
            soc[0] >= CURTAILED_SOC
            and pv_input > CURTAILED_MIN_INPUT
            and abs(pv_input - output) / pv_input < CURTAILED_MATCH
        )

    def _threshold(self, local: datetime) -> float:
        """Return the shading threshold of the current season.

        An unreadable season entity means winter: the limit that shades less.
        """
        options = self.config_entry.options
        if entity_id := options.get(CONF_SEASON):
            state = self.hass.states.get(entity_id)
            summer = bool(state) and state.state in options.get(CONF_SUMMER_STATES, ())
        else:
            northern = self.hass.config.latitude >= 0
            summer = (4 <= local.month <= 9) is northern
        return self.thresholds[THRESHOLD_SUMMER if summer else THRESHOLD_WINTER]

    async def async_set_threshold(self, season: str, value: float) -> None:
        """Change a threshold and apply it at once."""
        self.thresholds[season] = value
        await self.async_refresh()

    @callback
    def _schedule_save(self, now: datetime) -> None:
        """Save at a fixed time, not a fixed delay after the last change.

        ``async_delay_save`` starts over with every call. With an update every
        two minutes a constant delay would never run out, and a power cut
        would erase everything learned since the start.
        """
        if self._save_due is None:
            self._save_due = now + _SAVE_INTERVAL
        delay = max((self._save_due - now).total_seconds(), 0)
        self._store.async_delay_save(self._data_to_save, delay)

    @callback
    def _data_to_save(self) -> dict[str, Any]:
        self._save_due = None
        return {
            "thresholds": dict(self.thresholds),
            "demand": dict(self._demand),
            "sunshine_day": self._sunshine_day,
            "sunshine_seconds": round(self._sunshine_today.total_seconds()),
            "shading": {p: m.as_dict() for p, m in self.plant.shading.items()},
        }

    async def async_save(self) -> None:
        """Write everything now (unload, reload)."""
        await self._store.async_save(self._data_to_save())
