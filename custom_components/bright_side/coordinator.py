"""Data update coordinator for Bright Side.

One coordinator per config entry reads the configured sensors, runs the
calculation core and keeps what must survive a restart: the learned shading,
today's sunshine, the shading thresholds, the running shading demand, the
watch over weak panels, the hit rate of the forecast, the clear hours behind the
suggested efficiency, the hours compared with a weather station, the forecast
of the last day and the panels somebody has set aside. It also accepts or forgets
a learned shade when an administrator says so.
"""

from __future__ import annotations

import hashlib
import logging
import math
import traceback
from collections.abc import Callable
from dataclasses import dataclass, field, replace
from datetime import date, datetime, timedelta
from typing import TYPE_CHECKING, Any

from homeassistant.components.sensor import SensorDeviceClass
from homeassistant.config_entries import ConfigEntry
from homeassistant.const import (
    STATE_UNAVAILABLE,
    STATE_UNKNOWN,
    UnitOfIrradiance,
    UnitOfTemperature,
)
from homeassistant.core import (
    CALLBACK_TYPE,
    CoreState,
    Event,
    EventStateChangedData,
    HomeAssistant,
    State,
    callback,
)
from homeassistant.helpers import entity_registry as er
from homeassistant.helpers.aiohttp_client import async_get_clientsession
from homeassistant.helpers.debounce import Debouncer
from homeassistant.helpers.event import (
    async_track_point_in_utc_time,
    async_track_state_change_event,
    async_track_state_report_event,
)
from homeassistant.helpers.json import json_bytes
from homeassistant.helpers.storage import Store
from homeassistant.helpers.update_coordinator import DataUpdateCoordinator
from homeassistant.util import dt as dt_util
from homeassistant.util.json import json_loads
from homeassistant.util.unit_conversion import TemperatureConverter

from .arrangement import Arrangement
from .const import (
    CONF_AZIMUTH,
    CONF_BATTERY_SOC,
    CONF_EFFICIENCY,
    CONF_FORECAST_SOURCE,
    CONF_HORIZON,
    CONF_INVERTER_OUTPUT,
    CONF_PEAK_POWER,
    CONF_POWER,
    CONF_PV_INPUT,
    CONF_SEASON,
    CONF_STATION,
    CONF_STATION_CADENCE,
    CONF_SUMMER_STATES,
    CONF_TEMPERATURE,
    CONF_TILT,
    CONF_UPDATE_INTERVAL,
    CONF_USED_FOR_LIGHT,
    CONF_WEATHER_ENTITY,
    CURTAILED_MATCH,
    CURTAILED_MIN_INPUT,
    CURTAILED_SOC,
    DEFAULT_THRESHOLD_SUMMER,
    DEFAULT_THRESHOLD_WINTER,
    DEFAULT_UPDATE_INTERVAL,
    DOMAIN,
    SOURCE_METEOSWISS,
    SOURCE_NONE,
    SOURCE_OPEN_METEO,
    STATION_HOURLY,
    STATION_SEVERAL,
    SUBENTRY_FACADE,
    SUBENTRY_SURFACE,
    SUNSHINE_DNI,
)
from .engine.attention import LATER
from .engine.calibration import Suggestion
from .engine.caution import Hindsight, Outcome, cautious_share, hindsight
from .engine.clearsky import clear_sky_day
from .engine.demand import shading_demand
from .engine.forecast import (
    CURVE_STEP,
    Energy,
    Outlook,
    Step,
    energy,
    hourly,
    outlook,
    power_curve,
    split,
)
from .engine.forecast import forecast as forecast_steps
from .engine.horizon import parse_horizon
from .engine.nowcast import HORIZON as NOWCAST_HORIZON
from .engine.nowcast import Nowcast, correct
from .engine.plant import (
    BLACKOUT_ELEVATION,
    Facade,
    Plant,
    PlantState,
    Readings,
    Reason,
    Surface,
)
from .engine.score import Day, Score, Scorecard, predict
from .engine.shading import ShadingMap
from .engine.station import Difference, StationComparison
from .engine.sun import sun_position
from .panels import PANEL_ENTITY, PANEL_ID, panels_of
from .readings import number, watts
from .sources import (
    Interval,
    SourceError,
    SourceRateLimited,
    meteoswiss,
    open_meteo,
)

if TYPE_CHECKING:
    from .history import PlantHistory
    from .house_energy import HouseEnergy

_LOGGER = logging.getLogger(__name__)

# Modules, not functions: looked up at call time, so a test can patch them.
_SOURCES = {SOURCE_OPEN_METEO: open_meteo, SOURCE_METEOSWISS: meteoswiss}

# Cadence of ADR-0006: hourly at a minute of its own, after a failure 5, 10,
# 20 and 40 minutes, then hourly again. A 429 waits an hour.
FORECAST_INTERVAL = timedelta(hours=1)
FORECAST_RETRIES = tuple(timedelta(minutes=m) for m in (5, 10, 20, 40))
# The refresh at setup moves the next one to a slot at least this far away,
# so a restart a minute before the slot does not cost a second request.
_FORECAST_MIN_GAP = timedelta(minutes=30)
# Past intervals kept from an older forecast: enough for the whole local day.
_KEEP_PAST = timedelta(days=1)
# "The next hours" of the direct sun on a facade.
OUTLOOK_WINDOW = timedelta(hours=3)

STORAGE_VERSION = 1
# Raise it when the light itself is calculated differently: a store with another
# number keeps nothing of what was learned from the light.
LIGHT_MODEL = 2
_LEARNED_FROM_LIGHT = (
    "shading",
    "monitor",
    "calibration",
    "learned_with",
    "calibrated_with",
)
_SAVE_INTERVAL = timedelta(minutes=15)
# The learned shading is large and changes little: a store of its own.
_SHADE_SAVE_INTERVAL = timedelta(hours=1)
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
    # Per surface with several panels: weak panel -> share of its output missing.
    panel_problems: dict[str, dict[str, float]] = field(default_factory=dict)
    # Per surface the efficiency its clear hours suggest; nothing applies it.
    efficiency: dict[str, Suggestion] = field(default_factory=dict)
    # None when no weather source is chosen.
    forecast_source: str | None = None
    # Minutes since the forecast was fetched; None while there is none.
    forecast_age: int | None = None
    # None while there is no forecast that has not run out.
    forecast_energy: ForecastEnergy | None = None
    # How the forecasts of the last days fared; None without a weather source.
    score: Score | None = None
    # Direct sun expected on every facade; empty while there is no forecast.
    outlook: dict[str, Outlook] = field(default_factory=dict)
    # The light against a weather station; None without one (ADR-0010).
    station: StationDays | None = None


@dataclass(frozen=True)
class StationDays:
    """Difference to the station of the local day so far and of yesterday."""

    today: Difference
    yesterday: Difference


@dataclass(frozen=True)
class ForecastEnergy:
    """Expected energy of the local days; None where the forecast has a gap."""

    today: Energy | None
    remaining_today: Energy | None
    tomorrow: Energy | None
    # Quarter hour -> W per surface; quarters with a gap are left out.
    today_curve: dict[datetime, dict[str, float]] = field(default_factory=dict)
    tomorrow_curve: dict[datetime, dict[str, float]] = field(default_factory=dict)
    # Cautious energy in Wh per surface, None as key for the plant (ADR-0008).
    today_cautious: dict[str | None, float | None] = field(default_factory=dict)
    tomorrow_cautious: dict[str | None, float | None] = field(default_factory=dict)
    # How often such values held on past days, by the same keys.
    hindsight: dict[str | None, Hindsight] = field(default_factory=dict)


class ForecastUpdater:
    """Keep the forecast of one weather source fresh (ADR-0006).

    Runs beside the measurement and never holds it up. A failed refresh keeps
    the last forecast until its last interval has passed.
    """

    def __init__(
        self,
        hass: HomeAssistant,
        entry: ConfigEntry,
        source: str,
        on_update: Callable[[], None],
    ) -> None:
        self.hass = hass
        self.source = source
        self._module = _SOURCES[source]
        self.attribution: str = self._module.ATTRIBUTION
        self._entry = entry
        self._entity: str | None = entry.options.get(CONF_WEATHER_ENTITY)
        self._on_update = on_update
        self._offset = _slot_offset(entry.entry_id)
        self._intervals: list[Interval] = []
        self.updated: datetime | None = None
        self.failures = 0
        self.last_error: str | None = None
        self.next_refresh: datetime | None = None
        self._unsub: CALLBACK_TYPE | None = None
        # Listens for the weather entity after it was missing (ADR-0007).
        self._unwatch: CALLBACK_TYPE | None = None
        # Whether the current run of failures has been logged as a warning,
        # and whether an unexpected error has been logged with its traceback.
        self._warned = False
        self._traced = False
        self._stopped = False

    @callback
    def async_start(self, entry: ConfigEntry) -> None:
        """Fetch in the background now; setup does not wait for it."""
        entry.async_on_unload(self.async_stop)
        entry.async_create_background_task(
            self.hass, self.async_refresh(), f"{DOMAIN} forecast"
        )

    @callback
    def async_stop(self) -> None:
        """Cancel the next refresh and stop waiting for the weather entity."""
        self._stopped = True
        if self._unsub is not None:
            self._unsub()
            self._unsub = None
        self._stop_watching()

    async def async_refresh(self, _now: datetime | None = None) -> None:
        """Fetch the forecast once and schedule the next refresh."""
        # Never more than one pending refresh, also when this one did not come
        # from the timer.
        if self._unsub is not None:
            self._unsub()
            self._unsub = None
        # A state arriving during this fetch must not start a second one; a
        # failure below listens again.
        self._stop_watching()
        config = self.hass.config
        try:
            intervals = await self._fetch()
            # Hours become quarters, whatever the source (ADR-0007).
            quarters = [
                Interval(*i)
                for i in split(intervals, config.latitude, config.longitude)
            ]
        except Exception as err:
            # Anything that escapes here leaves no next refresh scheduled.
            # CancelledError is no Exception: an unload still stops the fetch.
            now = dt_util.utcnow()
            self.failures += 1
            missing = not self._entity_ready()
            if isinstance(err, SourceError):
                self.last_error = str(err)
                # Integrations set up in any order: while Home Assistant
                # starts, a missing weather entity is expected, no warning.
                expected = missing and self.hass.state is not CoreState.running
                log = _LOGGER.debug if self._warned or expected else _LOGGER.warning
                self._warned = self._warned or not expected
                # The message carries neither the URL nor the location (ADR-0006).
                log("Forecast not updated, keeping the last one: %s", err)
            else:
                self.last_error = f"Unexpected error ({type(err).__name__})"
                self._log_unexpected(err)
            if isinstance(err, SourceRateLimited):
                due = now + FORECAST_INTERVAL
            elif self.failures <= len(FORECAST_RETRIES):
                due = now + FORECAST_RETRIES[self.failures - 1]
            else:
                due = self._next_slot(now)
        else:
            now = dt_util.utcnow()
            self._intervals = _keep_past(self._intervals, quarters)
            self.updated = now
            self.failures, self.last_error = 0, None
            self._warned = self._traced = missing = False
            due = self._next_slot(now)
        if self._stopped:
            # A refresh fired by the timer is no entry task, so unload does
            # not cancel it; scheduling now would outlive the entry.
            return
        self.next_refresh = due
        self._unsub = async_track_point_in_utc_time(self.hass, self.async_refresh, due)
        if missing:
            # The retry stays as the fallback; the entity may come sooner.
            self._unwatch = async_track_state_change_event(
                self.hass, self._entity, self._entity_changed
            )
        self._on_update()

    def _log_unexpected(self, err: Exception) -> None:
        """Log an error no source expects, its traceback once per run of failures.

        Only the frames and the type: the message of a foreign exception may
        carry the URL or the location (ADR-0006).
        """
        if self._traced:
            _LOGGER.debug("Forecast not updated: unexpected %s", type(err).__name__)
            return
        self._traced = self._warned = True
        _LOGGER.error(
            "Forecast not updated, keeping the last one: unexpected %s\n%s",
            type(err).__name__,
            "".join(traceback.format_tb(err.__traceback__)).rstrip(),
        )

    def _entity_ready(self) -> bool:
        """Whether the weather entity can deliver; always for Open-Meteo."""
        if self._module is not meteoswiss or not self._entity:
            return True
        return _ready(self.hass.states.get(self._entity))

    @callback
    def _entity_changed(self, event: Event[EventStateChangedData]) -> None:
        """Fetch once, right away, when the weather entity is ready."""
        if self._stopped or not _ready(event.data["new_state"]):
            return
        self._stop_watching()
        # This fetch replaces the pending retry and schedules the next one.
        if self._unsub is not None:
            self._unsub()
            self._unsub = None
        self._entry.async_create_background_task(
            self.hass, self.async_refresh(), f"{DOMAIN} forecast"
        )

    @callback
    def _stop_watching(self) -> None:
        if self._unwatch is not None:
            self._unwatch()
            self._unwatch = None

    async def _fetch(self) -> list[Interval]:
        if self._module is meteoswiss:
            if not self._entity:
                raise SourceError("No MeteoSwiss weather entity chosen")
            return await meteoswiss.async_fetch(self.hass, self._entity)
        config = self.hass.config
        return await self._module.async_fetch(
            async_get_clientsession(self.hass), config.latitude, config.longitude
        )

    def _next_slot(self, now: datetime) -> datetime:
        slot = now.replace(minute=0, second=0, microsecond=0) + self._offset
        while slot < now + _FORECAST_MIN_GAP:
            slot += FORECAST_INTERVAL
        return slot

    def intervals(self, now: datetime | None = None) -> list[Interval]:
        """The intervals that have not ended yet; all of them without ``now``."""
        if now is None:
            return list(self._intervals)
        return [interval for interval in self._intervals if interval.end > now]

    def age(self, now: datetime) -> timedelta | None:
        """Time since the forecast was fetched, None once it has run out."""
        if self.updated is None or not self.intervals(now):
            return None
        return now - self.updated

    def as_dict(self, now: datetime) -> dict[str, Any]:
        """The intervals of the last day and after, to survive a restart."""
        return {
            "source": self.source,
            "updated": None if self.updated is None else self.updated.isoformat(),
            "intervals": [
                [i.start.isoformat(), i.end.isoformat(), i.global_, i.diffuse]
                for i in self._intervals
                if i.end > now - _KEEP_PAST
            ],
        }

    def restore(self, saved: dict[str, Any], now: datetime) -> None:
        """Take back the stored intervals of this source, before the first fetch.

        A source that starts at the running hour cannot deliver the morning
        again, and a restart without internet keeps the forecast, with the age
        it had (ADR-0006). A store without ``updated`` shows no age.
        """
        if saved.get("source") != self.source:
            return
        try:
            updated = saved.get("updated")
            updated = None if updated is None else datetime.fromisoformat(updated)
            intervals = [
                Interval(
                    datetime.fromisoformat(start),
                    datetime.fromisoformat(end),
                    float(global_),
                    float(diffuse),
                )
                for start, end, global_, diffuse in saved.get("intervals", [])
            ]
        except (TypeError, ValueError):
            _LOGGER.debug("Stored forecast not readable, starting without it")
            return
        self._intervals = [i for i in intervals if i.end > now - _KEEP_PAST]
        self.updated = updated if updated and updated.tzinfo else None


def _ready(state: State | None) -> bool:
    """Whether a weather entity has a state it can deliver a forecast in."""
    return state is not None and state.state not in (
        STATE_UNAVAILABLE,
        STATE_UNKNOWN,
    )


def _keep_past(old: list[Interval], new: list[Interval]) -> list[Interval]:
    """Add the last day of the old forecast that the new one no longer has.

    A source may start its forecast at midnight UTC, which is not midnight
    everywhere; without this, the morning of the local day would be lost.
    """
    if not new:
        return new
    first = new[0].start
    kept = [i for i in old if first - _KEEP_PAST < i.end <= first]
    return kept + new


def _slot_offset(entry_id: str) -> timedelta:
    """A minute within the hour that differs between installations.

    Derived from the entry so it survives a restart; ``hash()`` would not.
    """
    digest = hashlib.sha256(entry_id.encode()).digest()
    return timedelta(seconds=int.from_bytes(digest[:4]) % 3600)


@dataclass
class IntegrationData:
    """Everything a loaded entry needs, stored on ``entry.runtime_data``."""

    coordinator: IntegrationCoordinator
    arrangement: Arrangement
    history: PlantHistory
    energy: HouseEnergy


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
                    panels=tuple(p[PANEL_ID] for p in panels_of(data)),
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


def _restore_section(name: str, data: Any, restore: Callable[[Any], None]) -> bool:
    """Hand one stored section to ``restore``; False if it could not be read.

    A section that cannot be read starts empty instead of keeping the entry in
    setup retry for good: every retry would read the same data. ``restore``
    changes nothing before it raises. The warning names the section, never
    its content: users attach logs to public issues.
    """
    if data is None:
        return True
    try:
        restore(data)
    except Exception:
        _LOGGER.warning("Stored %s not readable, it starts empty", name)
        return False
    return True


def storage(hass: HomeAssistant, entry_id: str) -> Store[dict[str, Any]]:
    """Return the store of an entry."""
    return Store(hass, STORAGE_VERSION, f"{DOMAIN}.{entry_id}")


def shade_storage(hass: HomeAssistant, entry_id: str) -> Store[dict[str, Any]]:
    """Return the store of the learned shading of an entry."""
    return Store(hass, STORAGE_VERSION, f"{DOMAIN}.{entry_id}.shading")


def _shading_maps(data: Any) -> dict[str, ShadingMap]:
    """Read stored shading maps; raises on anything else."""
    return {str(p): ShadingMap.from_dict(bins) for p, bins in data.items()}


class IntegrationCoordinator(DataUpdateCoordinator[TwinData]):
    """Run the digital twin for one config entry."""

    config_entry: IntegrationConfigEntry

    def __init__(
        self,
        hass: HomeAssistant,
        entry: IntegrationConfigEntry,
        history: PlantHistory,
    ) -> None:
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
        self._shade_store = shade_storage(hass, entry.entry_id)
        # Whether the shade store holds the shading. Until it does, the main
        # store keeps it.
        self._shade_kept = False
        self._shade_due = False
        # The maps as they were last written.
        self._shade_written: tuple[tuple[str, ShadingMap, int], ...] = ()
        self._history = history
        self._demand: dict[str, bool] = {}
        # Panel -> local day on which somebody set it aside.
        self.set_aside: dict[str, str] = {}
        self._sunshine = False
        self._sunshine_today = timedelta()
        self._sunshine_day = ""
        self._last_update: datetime | None = None
        self._save_due: datetime | None = None
        # The weather source as it is, and moved towards the measurement.
        self._forecast_steps: list[Step] = []
        self._steps: list[Step] = []
        self.nowcast = Nowcast()
        self.scorecard = Scorecard([], [])
        self._past: (
            tuple[
                tuple[date, dict[str, Day]],
                dict[str | None, list[Outcome]],
                dict[str | None, Hindsight],
            ]
            | None
        ) = None
        source = entry.options.get(CONF_FORECAST_SOURCE, SOURCE_NONE)
        self.forecast = (
            None
            if source == SOURCE_NONE
            else ForecastUpdater(hass, entry, source, self._forecast_updated)
        )
        self.station = StationComparison() if entry.options.get(CONF_STATION) else None
        # The sensor with the measurement time of the station's values, and
        # which of the two was written since they were last read together.
        self._station_time: str | None = None
        self._station_written: set[str] = set()

    @callback
    def _forecast_updated(self) -> None:
        """Show the new forecast without calculating the light again."""
        if self.forecast is not None:
            # Hourly, on the loop: the plant's shading maps are only safe to
            # read here, where the measurement writes them.
            config = self.hass.config
            now = dt_util.utcnow()
            self._forecast_steps = forecast_steps(
                self.plant,
                self.forecast.intervals(),
                config.latitude,
                config.longitude,
            )
            self._steps = self._corrected(now)
            self._predict_tomorrow(now)
        if self.data is not None:
            # Same pattern as the station: leave the update timer alone.
            self.data = replace(self.data, **self._forecast_status(dt_util.utcnow()))
            self.async_update_listeners()

    def _forecast_status(self, now: datetime) -> dict[str, Any]:
        if self.forecast is None:
            return {}
        age = self.forecast.age(now)
        return {
            "forecast_source": self.forecast.source,
            "forecast_age": None if age is None else int(age.total_seconds() // 60),
            "forecast_energy": None if age is None else self._forecast_energy(now),
            "score": self.scorecard.score(dt_util.as_local(now).date().isoformat()),
            "outlook": {} if age is None else self._outlook(now),
        }

    def _outlook(self, now: datetime) -> dict[str, Outlook]:
        """Direct sun on every facade: the next hours, the first sun, the peaks."""
        today = dt_util.as_local(now).date()
        bounds = [
            (
                dt_util.start_of_local_day(today + timedelta(days=n)),
                dt_util.start_of_local_day(today + timedelta(days=n + 1)),
            )
            for n in (0, 1)
        ]
        threshold = self._threshold(dt_util.as_local(now))
        config = self.hass.config
        before = {} if self.data is None else self.data.outlook
        return {
            f.id: outlook(
                self._steps,
                f.id,
                threshold,
                now,
                OUTLOOK_WINDOW,
                bounds,
                config.latitude,
                config.longitude,
                before[f.id].first_sun if f.id in before else None,
            )
            for f in self.plant.facades
        }

    def _corrected(self, now: datetime) -> list[Step]:
        """The forecast with its next hours moved towards the measurement.

        Only the intervals within reach of the correction are calculated
        again; the rest is the forecast as the source delivered it.
        """
        if self.forecast is None:
            return self._forecast_steps
        config = self.hass.config
        elevation = sun_position(now, config.latitude, config.longitude).elevation
        level = self.nowcast.level(now, elevation)
        if level is None:
            return self._forecast_steps
        near = [
            i for i in self.forecast.intervals(now) if i.start < now + NOWCAST_HORIZON
        ]
        moved = forecast_steps(
            self.plant,
            correct(near, level, now, config.latitude, config.longitude),
            config.latitude,
            config.longitude,
        )
        by_start = {step.start: step for step in moved}
        return [by_start.get(step.start, step) for step in self._forecast_steps]

    def _predict_tomorrow(self, now: datetime) -> None:
        """Keep the forecast of tomorrow; the last one before midnight counts.

        The hit rate judges the weather source, so the measurement of today
        stays out of it.
        """
        today = dt_util.as_local(now).date()
        tomorrow = today + timedelta(days=1)
        config = self.hass.config
        prediction = predict(
            self._forecast_steps,
            dt_util.start_of_local_day(tomorrow),
            dt_util.start_of_local_day(tomorrow + timedelta(days=1)),
            config.latitude,
            config.longitude,
        )
        if prediction is not None:
            self.scorecard.predict(
                tomorrow.isoformat(), prediction, today.isoformat()
            )
        self._history.async_predict(self._forecast_steps, today)

    def _energy(self, start: datetime, end: datetime) -> Energy | None:
        config = self.hass.config
        return energy(self._steps, start, end, config.latitude, config.longitude)

    def _rest_of_today(self, now: datetime) -> Energy | None:
        """Energy until local midnight; None unless the forecast covers all of it."""
        today = dt_util.as_local(now).date()
        return self._energy(now, dt_util.start_of_local_day(today + timedelta(days=1)))

    def _forecast_energy(self, now: datetime) -> ForecastEnergy:
        """Energy of today, of the rest of today and of tomorrow, local days."""
        today = dt_util.as_local(now).date()
        midnight = dt_util.start_of_local_day(today + timedelta(days=1))
        after = dt_util.start_of_local_day(today + timedelta(days=2))
        config = self.hass.config

        def curve(start: datetime, end: datetime) -> dict[datetime, dict[str, float]]:
            return power_curve(
                self._steps, start, end, config.latitude, config.longitude
            )

        past, held = self._past_days(today)

        def cautious(day: date, expected: Energy | None) -> dict[str | None, Any]:
            """The cautious part of the forecast, by days before today."""
            if expected is None:
                return {}
            clear = clear_sky_day(day, config.latitude, config.longitude)
            values: dict[str | None, float | None] = {}
            for key, outcomes in past.items():
                wh = expected.total if key is None else expected.surfaces.get(key, 0.0)
                share = cautious_share(outcomes, today, wh / clear if clear else 0.0)
                values[key] = None if share is None else share * wh
            return values

        whole_day = self._energy(dt_util.start_of_local_day(today), midnight)
        next_day = self._energy(midnight, after)
        return ForecastEnergy(
            today=whole_day,
            remaining_today=self._rest_of_today(now),
            tomorrow=next_day,
            today_cautious=cautious(today, whole_day),
            tomorrow_cautious=cautious(today + timedelta(days=1), next_day),
            hindsight=held,
            today_curve=curve(dt_util.start_of_local_day(today), midnight),
            tomorrow_curve=curve(midnight, after),
        )

    def _past_days(
        self, today: date
    ) -> tuple[dict[str | None, list[Outcome]], dict[str | None, Hindsight]]:
        """Finished days and how the cautious value did on them, once a day."""
        days = self.scorecard.days
        if self._past is None or self._past[0] != (today, days):
            config = self.hass.config
            past = {
                key: self.scorecard.outcomes(key, config.latitude, config.longitude)
                for key in (None, *(s.id for s in self.plant.surfaces))
            }
            held = {key: hindsight(outcomes, today) for key, outcomes in past.items()}
            self._past = (today, days), past, held
        return self._past[1], self._past[2]

    def rest_of_today(
        self,
    ) -> dict[datetime, tuple[dict[str, float], dict[str, float]]]:
        """Power per panel and direct sun per facade, from now to midnight.

        By quarter hours; one that the forecast does not cover is missing, and
        in the dark both parts are empty.
        """
        now = dt_util.utcnow()
        if self.forecast is None or self.forecast.age(now) is None:
            return {}
        hour = now.replace(minute=0, second=0, microsecond=0)
        start = now - (now - hour) % CURVE_STEP
        end = dt_util.start_of_local_day(
            dt_util.as_local(now).date() + timedelta(days=1)
        )
        config = self.hass.config
        panels, facades = (
            power_curve(
                self._steps, start, end, config.latitude, config.longitude, part
            )
            for part in (lambda s: s.panels, lambda s: s.facades)
        )
        return {at: (power, facades[at]) for at, power in panels.items()}

    def covers_rest_of_today(self) -> bool:
        """Whether "still to come" can be told, by the rule of its sensor."""
        now = dt_util.utcnow()
        if self.forecast is None or self.forecast.age(now) is None:
            return False
        return self._rest_of_today(now) is not None

    def forecast_hours(self) -> dict[datetime, float] | None:
        """Expected energy of the plant in Wh per hour, None without forecast."""
        if self.forecast is None or self.forecast.age(dt_util.utcnow()) is None:
            return None
        return hourly(self._steps)

    async def _async_setup(self) -> None:
        """Restore what was learned and start listening to the sensors."""
        saved = await self._store.async_load() or {}
        if not isinstance(saved, dict):
            _LOGGER.warning("Stored data not readable, starting without it")
            saved = {}
        if saved and saved.get("light_model") != LIGHT_MODEL:
            saved = {k: v for k, v in saved.items() if k not in _LEARNED_FROM_LIGHT}
        _restore_section(
            "thresholds", saved.get("thresholds"), self._restore_thresholds
        )
        _restore_section("demand", saved.get("demand"), self._restore_demand)
        sunshine = {
            k: saved[k] for k in ("sunshine_day", "sunshine_seconds") if k in saved
        }
        _restore_section("sunshine", sunshine or None, self._restore_sunshine)
        stored, shading = await self._async_load_shading()
        from_store = shading is not None
        if shading is not None:
            shade_learned_with = stored.get("learned_with")
        else:
            # Written by an earlier version, or the move did not get through.
            shade_learned_with = saved.get("learned_with")
            shading = {}

            def restore_shading(data: dict[str, Any]) -> None:
                shading.update(_shading_maps(data))

            _restore_section("shading", saved.get("shading"), restore_shading)
            if stored is None and "calibrated_with" in saved:
                _LOGGER.warning("Stored shading is missing, it starts empty")
        if not saved and any(m.as_dict() for m in shading.values()):
            _LOGGER.warning("Stored data is missing, only the shading is kept")
        self.plant = build_plant(self.config_entry, shading)
        _restore_section("monitor", saved.get("monitor"), self.plant.monitor.restore)
        _restore_section(
            "calibration", saved.get("calibration"), self.plant.calibration.restore
        )
        # After both: a surface that changed since starts over (ADR-0004).
        calibrated_with = saved.get("calibrated_with", saved.get("learned_with"))
        if calibrated_with == shade_learned_with:
            _restore_section("learned_with", calibrated_with, self.plant.carry_over)
        else:
            _restore_section(
                "learned_with", shade_learned_with, self.plant.carry_over_shading
            )
            _restore_section(
                "calibrated_with", calibrated_with, self.plant.carry_over_calibration
            )

        _restore_section("set_aside", saved.get("set_aside"), self._restore_set_aside)

        def new_scorecard() -> Scorecard:
            return Scorecard(
                [s.id for s in self.plant.surfaces], [f.id for f in self.plant.facades]
            )

        self.scorecard = new_scorecard()
        if not _restore_section("score", saved.get("score"), self.scorecard.restore):
            self.scorecard = new_scorecard()
        # Last, as the move needs the plant as restored: at once where the
        # store does not hold it yet, or holds it for other surfaces.
        self._shade_kept = from_store or "shading" not in saved
        self._shade_written = self._shade_state()
        if (
            stored is None
            or (not from_store and "shading" in saved)
            or (from_store and shade_learned_with != self.plant.learned_with())
        ):
            await self._async_save_shading()

        self.config_entry.async_on_unload(
            async_track_state_change_event(
                self.hass, self._power_entities(), self._async_source_changed
            )
        )
        if self.forecast is not None:
            forecast = self.forecast
            _restore_section(
                "forecast",
                saved.get("forecast"),
                lambda data: forecast.restore(data, dt_util.utcnow()),
            )
            # The first update shows the stored forecast, even while the first
            # fetch still waits for a timeout.
            self._forecast_updated()
            self.forecast.async_start(self.config_entry)
        if self.station is not None:
            if not _restore_section(
                "station", saved.get("station"), self.station.restore
            ):
                self.station = StationComparison()
            station = self.config_entry.options[CONF_STATION]
            if self._station_cadence == STATION_SEVERAL:
                self._station_time = self._measurement_time(station)
            # A value already there counts only with its measurement time;
            # without one, only what arrives from now on is compared.
            if self._station_time is not None:
                self._file_measured()
            # "Reported" catches a value equal to the one before.
            entities = [e for e in (station, self._station_time) if e]
            for track in (
                async_track_state_change_event,
                async_track_state_report_event,
            ):
                self.config_entry.async_on_unload(
                    track(self.hass, entities, self._async_station_reported)
                )

    async def _async_load_shading(
        self,
    ) -> tuple[Any, dict[str, ShadingMap] | None]:
        """Read the shade store: what is in it, and its maps if they count.

        Where it can be read it counts, whatever the main store still holds.
        The content is None only without a file.
        """
        try:
            stored: Any = await self._shade_store.async_load()
            if stored is None:
                return None, None
            if stored.get("light_model") != LIGHT_MODEL:
                return {}, None
            return stored, _shading_maps(stored["shading"])
        except Exception:
            # Neither the error nor the content: users attach logs to issues.
            _LOGGER.warning("Stored shading store not readable")
            return {}, None

    def _restore_thresholds(self, data: dict[str, Any]) -> None:
        values = {k: float(data[k]) for k in self.thresholds if k in data}
        if not all(math.isfinite(v) for v in values.values()):
            raise ValueError("threshold not finite")
        self.thresholds.update(values)

    def _restore_demand(self, data: dict[str, Any]) -> None:
        self._demand = {str(facade): bool(on) for facade, on in data.items()}

    def _restore_set_aside(self, data: dict[str, Any]) -> None:
        """Take over the panels that still exist."""
        days = {p: date.fromisoformat(day).isoformat() for p, day in data.items()}
        known = {p for s in self.plant.surfaces for p in s.panels}
        self.set_aside = {p: day for p, day in days.items() if p in known}

    def _restore_sunshine(self, data: dict[str, Any]) -> None:
        day = data.get("sunshine_day", "")
        if not isinstance(day, str):
            raise TypeError("day not a string")
        seconds = timedelta(seconds=float(data.get("sunshine_seconds", 0)))
        self._sunshine_day, self._sunshine_today = day, seconds

    @property
    def _station_cadence(self) -> str:
        return self.config_entry.options.get(CONF_STATION_CADENCE, STATION_SEVERAL)

    def _measurement_time(self, station: str) -> str | None:
        """The MeteoSwiss sensor that says when the station's value was measured.

        Found through the entity registry: the one enabled timestamp sensor of
        the same integration on the station's device (docs/upstream.md).
        """
        registry = er.async_get(self.hass)
        entry = registry.async_get(station)
        if entry is None or entry.platform != meteoswiss.INTEGRATION:
            return None
        if entry.device_id is None:
            return None
        found = [
            e.entity_id
            for e in er.async_entries_for_device(registry, entry.device_id)
            if e.domain == "sensor"
            and e.platform == entry.platform
            and (e.device_class or e.original_device_class)
            == SensorDeviceClass.TIMESTAMP
        ]
        return found[0] if len(found) == 1 else None

    def _station_value(self) -> float | None:
        number = self._number(self.config_entry.options[CONF_STATION])
        if number is None or number[1] not in (
            None,
            UnitOfIrradiance.WATTS_PER_SQUARE_METER,
        ):
            return None
        return number[0]

    @property
    def station_reports(self) -> bool:
        """Whether the weather station has a value that can be compared."""
        return self._station_value() is not None

    def _file_measured(self) -> bool:
        """File the station's value under its measurement time."""
        if self.station is None or self._station_time is None:
            return False
        state = self.hass.states.get(self._station_time)
        measured = dt_util.parse_datetime(state.state) if state else None
        value = self._station_value()
        if measured is None or measured.tzinfo is None or value is None:
            return False
        self.station.measured(dt_util.as_utc(measured), value)
        return True

    @callback
    def _async_station_reported(self, event: Event[Any]) -> None:
        """File the station's value and show the difference."""
        if self.station is None:
            return
        now = dt_util.utcnow()
        if self._station_time is not None:
            # Value and time are written one after the other in the same
            # update, in either order: read them once both are new, so a new
            # value is never paired with the old time.
            self._station_written.add(event.data["entity_id"])
            if len(self._station_written) < 2:
                return
            self._station_written.clear()
            if not self._file_measured():
                return
        elif (value := self._station_value()) is None:
            return
        elif self._station_cadence == STATION_HOURLY:
            self.station.report(now, value)
        else:
            self.station.live(now, value)
        self._schedule_save(now)
        if self.data is not None:
            # Not async_set_updated_data: it would restart the update timer, and
            # a station that reports faster than the interval would starve it.
            self.data = replace(self.data, station=self._station_days(now))
            self.async_update_listeners()

    def _station_days(self, now: datetime) -> StationDays | None:
        if self.station is None:
            return None
        today = dt_util.as_local(now).date()
        yesterday, midnight, tomorrow = (
            dt_util.start_of_local_day(today + timedelta(days=n)) for n in (-1, 0, 1)
        )
        return StationDays(
            today=self.station.difference(midnight, tomorrow),
            yesterday=self.station.difference(yesterday, midnight),
        )

    def _power_entities(self) -> list[str]:
        entities: set[str] = set()
        for subentry in self.config_entry.subentries.values():
            entities.update(p[PANEL_ENTITY] for p in panels_of(subentry.data))
            if power := subentry.data.get(CONF_POWER):
                entities.add(power)
        return sorted(entities)

    async def _async_source_changed(self, event: Event[EventStateChangedData]) -> None:
        await self.async_request_refresh()

    async def _async_update_data(self) -> TwinData:
        now = dt_util.utcnow()
        local = dt_util.as_local(now)
        day = local.date().isoformat()
        config = self.hass.config
        sun = sun_position(now, config.latitude, config.longitude)
        curtailed = self._curtailed()
        readings = self._readings(curtailed)
        state = self.plant.evaluate(sun, readings, day, local.strftime("%Y-%m-%dT%H"))

        self._count_sunshine(now, day)
        self._sunshine = bool(state.light and state.light.dni > SUNSHINE_DNI)
        threshold = self._threshold(dt_util.as_local(now))
        if self.station is not None:
            self.station.observe(
                now, state.light.ghi if state.valid and state.light else None
            )
        if self.forecast is not None:
            self.nowcast.observe(now, sun, state.light if state.valid else None)
            self._steps = self._corrected(now)
            self.scorecard.observe(
                now,
                day,
                sun.elevation > 0,
                self._yields(readings, state.reason, sun.elevation),
                state.facades,
                curtailed,
                threshold,
            )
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
            panel_problems=self.plant.monitor.problems(),
            efficiency=self.plant.calibration.suggestions(),
            station=self._station_days(now),
            **self._forecast_status(now),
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

    def _yields(
        self, readings: Readings, reason: Reason, elevation: float
    ) -> dict[str, float | None]:
        """Measured power per surface, the sum of its panels (ADR-0004).

        A surface sensor steps in while a panel is silent. Daylight without any
        power is missing data, not a dark day (docs/upstream.md).
        """
        result: dict[str, float | None] = {}
        for surface in self.plant.surfaces:
            if reason is Reason.BLACKOUT:
                result[surface.id] = None
                continue
            panels = [readings.panels.get(p) for p in surface.panels]
            if panels and None not in panels:
                value = sum(p for p in panels if p is not None)
            else:
                value = readings.surfaces.get(surface.id)
            if value is None and elevation <= BLACKOUT_ELEVATION:
                # Inverters and optimizers wake up after sunrise and sleep
                # before sunset; this low, silence is next to no yield.
                value = sum(p for p in panels if p is not None)
            result[surface.id] = value
        return result

    def _number(self, entity_id: str | None) -> tuple[float, str | None] | None:
        return number(self.hass, entity_id)

    def _power(self, entity_id: str | None) -> float | None:
        return watts(self.hass, entity_id)

    def power_now(self) -> float | None:
        """What the plant delivers at this moment, in W, from what reports.

        As the history counts it (ADR-0014): a surface with panels is their sum.
        None when it is light and nothing reports.
        """
        readings = self._readings(False)
        known: list[float] = []
        for surface in self.plant.surfaces:
            panels = [
                power
                for panel in surface.panels
                if (power := readings.panels.get(panel)) is not None
            ]
            if not panels and (whole := readings.surfaces.get(surface.id)) is not None:
                panels = [whole]
            known += panels
        if known:
            return max(sum(known), 0.0)
        config = self.hass.config
        sun = sun_position(dt_util.utcnow(), config.latitude, config.longitude)
        dark = bool(self.plant.surfaces) and sun.elevation <= BLACKOUT_ELEVATION
        return 0.0 if dark else None

    def _readings(self, curtailed: bool) -> Readings:
        surfaces: dict[str, float | None] = {}
        panels: dict[str, float | None] = {}
        for subentry in self.config_entry.subentries.values():
            if subentry.subentry_type != SUBENTRY_SURFACE:
                continue
            surfaces[subentry.subentry_id] = self._power(subentry.data.get(CONF_POWER))
            for panel in panels_of(subentry.data):
                panels[panel[PANEL_ID]] = self._power(panel[PANEL_ENTITY])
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
        """Return the shading threshold of the current season."""
        return self.thresholds[self.season(local)]

    def season(self, local: datetime) -> str:
        """Which of the two thresholds holds at a local time.

        An unreadable season entity means winter: the limit that shades less.
        """
        options = self.config_entry.options
        if entity_id := options.get(CONF_SEASON):
            state = self.hass.states.get(entity_id)
            summer = bool(state) and state.state in options.get(CONF_SUMMER_STATES, ())
        else:
            northern = self.hass.config.latitude >= 0
            summer = (4 <= local.month <= 9) is northern
        return THRESHOLD_SUMMER if summer else THRESHOLD_WINTER

    async def async_set_threshold(self, season: str, value: float) -> None:
        """Change a threshold and apply it at once."""
        self.thresholds[season] = value
        await self.async_refresh()

    async def async_accept_shade(self, unit: str) -> bool:
        """Store the present shade of a unit as normal; False without a value.

        At the sun of the last update: a bin that was entered since then has
        no value yet.
        """
        day = dt_util.now().date().isoformat()
        if not self.plant.accept_shade(unit, self.data.plant.sun, day):
            return False
        await self._async_shade_changed()
        return True

    async def async_forget_shade(self, unit: str) -> None:
        """Forget the learned shading of a unit, its past included."""
        self.plant.forget_shade(unit)
        # Before the map is stored: a power cut must not bring the past back.
        await self._history.async_leave_past(unit)
        await self._async_shade_changed()

    async def async_set_aside(self, panel: str) -> date:
        """Leave a panel out of the list for a week; the day it may come back."""
        today = dt_util.now().date()
        self.set_aside[panel] = today.isoformat()
        # At once, like an accepted shade.
        await self.async_save()
        return today + LATER

    async def _async_shade_changed(self) -> None:
        # Stored at once: somebody decided this, a power cut must not undo it.
        await self.async_save()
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
        # Asked once, so that the hour is not started over.
        if not self._shade_due and self._shade_state() != self._shade_written:
            self._shade_due = True
            self._shade_store.async_delay_save(
                self._shade_to_save, _SHADE_SAVE_INTERVAL.total_seconds()
            )

    def _shade_state(self) -> tuple[tuple[str, ShadingMap, int], ...]:
        """Which maps there are and how often each has changed."""
        return tuple((p, m, m.revision) for p, m in self.plant.shading.items())

    def _shade_data(self) -> dict[str, Any]:
        return {
            "light_model": LIGHT_MODEL,
            "shading": {p: m.as_dict() for p, m in self.plant.shading.items()},
            "learned_with": self.plant.learned_with(),
        }

    @callback
    def _shade_to_save(self) -> dict[str, Any]:
        self._shade_due = False
        self._shade_written = self._shade_state()
        return self._shade_data()

    @callback
    def _data_to_save(self) -> dict[str, Any]:
        self._save_due = None
        return {
            "light_model": LIGHT_MODEL,
            "thresholds": dict(self.thresholds),
            "demand": dict(self._demand),
            "sunshine_day": self._sunshine_day,
            "sunshine_seconds": round(self._sunshine_today.total_seconds()),
            # The calibration rests on these values; the shading has its own
            # copy, which may be up to an hour older.
            **(
                {"calibrated_with": self.plant.learned_with()}
                if self._shade_kept
                else {k: v for k, v in self._shade_data().items() if k != "light_model"}
            ),
            "monitor": self.plant.monitor.as_dict(),
            "calibration": self.plant.calibration.as_dict(),
            "score": self.scorecard.as_dict(),
            "station": self.station.as_dict() if self.station else {},
            "forecast": (
                self.forecast.as_dict(dt_util.utcnow()) if self.forecast else {}
            ),
            # Only when there is one: for everybody else the file stays as it was.
            **({"set_aside": dict(self.set_aside)} if self.set_aside else {}),
        }

    async def async_save(self) -> None:
        """Write everything now (unload, reload)."""
        # The shading first: the main store drops it only once it is written.
        await self._async_save_shading()
        await self._store.async_save(self._data_to_save())

    async def _async_save_shading(self) -> None:
        data = self._shade_to_save()
        await self._shade_store.async_save(data)
        if self._shade_kept:
            return
        # A failed write is only logged by Home Assistant, so read it back.
        try:
            fresh = shade_storage(self.hass, self.config_entry.entry_id)
            read = await fresh.async_load()
        except Exception:
            read = None
        self._shade_kept = read == json_loads(json_bytes(data))
        if not self._shade_kept and self.hass.state is not CoreState.stopping:
            _LOGGER.warning("Shading not written, it stays in the main store")
