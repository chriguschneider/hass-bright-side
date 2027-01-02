"""Config flow: the plant, then its surfaces and facades as subentries."""

from __future__ import annotations

from typing import Any, Literal

import voluptuous as vol
from homeassistant.components.sensor import SensorDeviceClass
from homeassistant.config_entries import (
    ConfigEntry,
    ConfigFlow,
    ConfigFlowResult,
    ConfigSubentryFlow,
    OptionsFlow,
    SubentryFlowResult,
)
from homeassistant.const import (
    ATTR_UNIT_OF_MEASUREMENT,
    CONF_NAME,
    PERCENTAGE,
    Platform,
    UnitOfEnergy,
    UnitOfIrradiance,
    UnitOfPower,
)
from homeassistant.core import HomeAssistant, callback
from homeassistant.helpers import entity_registry as er
from homeassistant.helpers.selector import (
    BooleanSelector,
    DateSelector,
    EntitySelector,
    EntitySelectorConfig,
    NumberSelector,
    NumberSelectorConfig,
    NumberSelectorMode,
    SelectOptionDict,
    SelectSelector,
    SelectSelectorConfig,
    TextSelector,
    TextSelectorConfig,
)
from homeassistant.util import dt as dt_util

from .const import (
    BATTERY_CHARGES,
    BATTERY_DISCHARGES,
    BATTERY_SHOWS,
    BATTERY_SUGGESTS,
    CONF_AZIMUTH,
    CONF_BATTERY_CAPACITY,
    CONF_BATTERY_CAPACITY_ENTITY,
    CONF_BATTERY_CHARGING,
    CONF_BATTERY_DISCHARGING,
    CONF_BATTERY_MODE,
    CONF_BATTERY_PERCENT,
    CONF_BATTERY_POSITIVE,
    CONF_BATTERY_POWER,
    CONF_BATTERY_RESERVE,
    CONF_BATTERY_RESERVE_ENTITY,
    CONF_BATTERY_SOC,
    CONF_BUY_PRICE,
    CONF_BUY_PRICE_ENTITY,
    CONF_EFFICIENCY,
    CONF_ENERGY,
    CONF_FORECAST_SOURCE,
    CONF_GRID_EXPORT,
    CONF_GRID_IMPORT,
    CONF_GRID_POSITIVE,
    CONF_GRID_POWER,
    CONF_HORIZON,
    CONF_HOUSE_POWER,
    CONF_INVERTER_OUTPUT,
    CONF_NO_HUMOUR,
    CONF_PANEL_ENTITIES,
    CONF_PANELS,
    CONF_PEAK_POWER,
    CONF_PLANT_COST,
    CONF_PLANT_SINCE,
    CONF_POWER,
    CONF_PV_INPUT,
    CONF_SEASON,
    CONF_SELL_PRICE,
    CONF_SELL_PRICE_ENTITY,
    CONF_SIDEBAR,
    CONF_STATION,
    CONF_STATION_CADENCE,
    CONF_SUMMER_STATES,
    CONF_TEMPERATURE,
    CONF_TILT,
    CONF_UPDATE_INTERVAL,
    CONF_USED_FOR_LIGHT,
    CONF_WEATHER_ENTITY,
    DEFAULT_UPDATE_INTERVAL,
    DOMAIN,
    FORECAST_SOURCES,
    GRID_BUYS,
    GRID_SELLS,
    MAX_UPDATE_INTERVAL,
    MIN_PEAK_POWER,
    MIN_UPDATE_INTERVAL,
    SOURCE_METEOSWISS,
    SOURCE_NONE,
    STATION_CADENCES,
    STATION_SEVERAL,
    SUBENTRY_FACADE,
    SUBENTRY_SURFACE,
)
from .energy_dashboard import async_suggestions
from .engine.horizon import HorizonError, parse_horizon
from .panels import (
    PANEL_ENTITY,
    PANEL_ID,
    PANEL_LABEL,
    assign,
    panel_unique_ids,
    panels_of,
)
from .readings import number_of
from .sources.meteoswiss import INTEGRATION as METEOSWISS_INTEGRATION

_CURTAILMENT = (CONF_BATTERY_SOC, CONF_PV_INPUT, CONF_INVERTER_OUTPUT)

# The answer that opens the steps for house, grid, battery and prices. Not stored.
CHANGE_ENERGY = "change_energy"

# Answer in the replace step: the sensor is a panel of its own.
NEW_PANEL = "new"


def _sensor(device_class: SensorDeviceClass, multiple: bool = False) -> EntitySelector:
    return EntitySelector(
        EntitySelectorConfig(
            domain=Platform.SENSOR, device_class=device_class, multiple=multiple
        )
    )


# Without a device class: several inverter integrations report the state of
# charge as a plain percentage, and the form would hide exactly that sensor.
_BATTERY = EntitySelector(EntitySelectorConfig(domain=Platform.SENSOR))


def _number(
    low: float, high: float, unit: str, step: float | Literal["any"] = 1
) -> NumberSelector:
    return NumberSelector(
        NumberSelectorConfig(
            min=low,
            max=high,
            step=step,
            unit_of_measurement=unit,
            mode=NumberSelectorMode.BOX,
        )
    )


PLANT_FIELDS: dict[vol.Marker, Any] = {
    vol.Optional(CONF_TEMPERATURE): _sensor(SensorDeviceClass.TEMPERATURE),
    vol.Optional(CONF_BATTERY_SOC): _BATTERY,
    vol.Optional(CONF_PV_INPUT): _sensor(SensorDeviceClass.POWER),
    vol.Optional(CONF_INVERTER_OUTPUT): _sensor(SensorDeviceClass.POWER),
    vol.Optional(CONF_SEASON): EntitySelector(),
    vol.Optional(CONF_SUMMER_STATES): TextSelector(TextSelectorConfig(multiple=True)),
    # Compared, never used for the light (ADR-0010).
    vol.Optional(CONF_STATION): _sensor(SensorDeviceClass.IRRADIANCE),
    vol.Required(CONF_STATION_CADENCE, default=STATION_SEVERAL): SelectSelector(
        SelectSelectorConfig(
            options=list(STATION_CADENCES), translation_key=CONF_STATION_CADENCE
        )
    ),
}
# A new plant is asked about the page, and gets it unless somebody says no. In
# the options it counts as off where it was never set (ADR-0012).
USER_SCHEMA = vol.Schema(
    {**PLANT_FIELDS, vol.Required(CONF_SIDEBAR, default=True): BooleanSelector()}
)
OPTIONS_SCHEMA = vol.Schema(
    {
        **PLANT_FIELDS,
        vol.Required(CONF_UPDATE_INTERVAL, default=DEFAULT_UPDATE_INTERVAL): vol.All(
            _number(MIN_UPDATE_INTERVAL, MAX_UPDATE_INTERVAL, "min"), vol.Coerce(int)
        ),
        # The form text says what leaves Home Assistant (ADR-0006).
        vol.Required(CONF_FORECAST_SOURCE, default=SOURCE_NONE): SelectSelector(
            SelectSelectorConfig(
                options=list(FORECAST_SOURCES),
                translation_key=CONF_FORECAST_SOURCE,
            )
        ),
        vol.Required(CONF_SIDEBAR, default=False): BooleanSelector(),
        vol.Required(CONF_NO_HUMOUR, default=False): BooleanSelector(),
        # Last, and off every time: who changes something else is not led there.
        vol.Required(CHANGE_ENERGY, default=False): BooleanSelector(),
    }
)
# House, grid, battery and prices (ADR-0015). Some inverters offer capacity and
# reserve as a number that can be set, and a price is often a helper.
_ANY_NUMBER = EntitySelector(
    EntitySelectorConfig(domain=[Platform.SENSOR, Platform.NUMBER, "input_number"])
)
HOUSE_GRID_SCHEMA = vol.Schema(
    {
        vol.Optional(CONF_HOUSE_POWER): _sensor(SensorDeviceClass.POWER),
        vol.Optional(CONF_GRID_POWER): _sensor(SensorDeviceClass.POWER),
        vol.Optional(CONF_GRID_IMPORT): _sensor(SensorDeviceClass.POWER),
        vol.Optional(CONF_GRID_EXPORT): _sensor(SensorDeviceClass.POWER),
    }
)
BATTERY_SCHEMA = vol.Schema(
    {
        vol.Optional(CONF_BATTERY_POWER): _sensor(SensorDeviceClass.POWER),
        vol.Optional(CONF_BATTERY_CHARGING): _sensor(SensorDeviceClass.POWER),
        vol.Optional(CONF_BATTERY_DISCHARGING): _sensor(SensorDeviceClass.POWER),
        vol.Optional(CONF_BATTERY_PERCENT): _BATTERY,
        vol.Optional(CONF_BATTERY_CAPACITY): _number(
            0.1, 1000, UnitOfEnergy.KILO_WATT_HOUR, 0.01
        ),
        vol.Optional(CONF_BATTERY_CAPACITY_ENTITY): _ANY_NUMBER,
        vol.Optional(CONF_BATTERY_RESERVE): _number(0, 100, PERCENTAGE),
        vol.Optional(CONF_BATTERY_RESERVE_ENTITY): _ANY_NUMBER,
        vol.Required(CONF_BATTERY_MODE, default=BATTERY_SHOWS): SelectSelector(
            SelectSelectorConfig(
                options=[BATTERY_SHOWS, BATTERY_SUGGESTS],
                translation_key=CONF_BATTERY_MODE,
            )
        ),
    }
)
# What a positive value of a sensor for both ways means, asked for each of them.
_DIRECTIONS = {
    CONF_GRID_POWER: (CONF_GRID_POSITIVE, [GRID_BUYS, GRID_SELLS]),
    CONF_BATTERY_POWER: (
        CONF_BATTERY_POSITIVE,
        [BATTERY_CHARGES, BATTERY_DISCHARGES],
    ),
}
# One sensor for both ways or one for each, and a number or a sensor.
_BOTH_WAYS = (
    (CONF_GRID_POWER, CONF_GRID_IMPORT, CONF_GRID_EXPORT),
    (CONF_BATTERY_POWER, CONF_BATTERY_CHARGING, CONF_BATTERY_DISCHARGING),
)
_EITHER = (
    (CONF_BATTERY_CAPACITY, CONF_BATTERY_CAPACITY_ENTITY),
    (CONF_BATTERY_RESERVE, CONF_BATTERY_RESERVE_ENTITY),
    (CONF_BUY_PRICE, CONF_BUY_PRICE_ENTITY),
    (CONF_SELL_PRICE, CONF_SELL_PRICE_ENTITY),
)


def _prices_schema(currency: str) -> vol.Schema:
    price = _number(0, 1000, f"{currency}/{UnitOfEnergy.KILO_WATT_HOUR}", "any")
    return vol.Schema(
        {
            vol.Optional(CONF_BUY_PRICE): price,
            vol.Optional(CONF_BUY_PRICE_ENTITY): _ANY_NUMBER,
            vol.Optional(CONF_SELL_PRICE): price,
            vol.Optional(CONF_SELL_PRICE_ENTITY): _ANY_NUMBER,
            vol.Optional(CONF_PLANT_COST): _number(1, 100_000_000, currency),
            vol.Optional(CONF_PLANT_SINCE): DateSelector(),
        }
    )


# Only weather entities of the MeteoSwiss integration (ADR-0007).
METEOSWISS_SCHEMA = vol.Schema(
    {
        vol.Required(CONF_WEATHER_ENTITY): EntitySelector(
            EntitySelectorConfig(
                domain=Platform.WEATHER, integration=METEOSWISS_INTEGRATION
            )
        ),
    }
)
SURFACE_SCHEMA = vol.Schema(
    {
        vol.Required(CONF_NAME): TextSelector(),
        vol.Required(CONF_AZIMUTH): _number(0, 360, "°"),
        vol.Required(CONF_TILT): _number(0, 90, "°"),
        vol.Required(CONF_PEAK_POWER): _number(1, 1_000_000, UnitOfPower.WATT),
        # Panels first: calculating every panel is the default (ADR-0004).
        vol.Optional(CONF_PANEL_ENTITIES): _sensor(
            SensorDeviceClass.POWER, multiple=True
        ),
        vol.Optional(CONF_POWER): _sensor(SensorDeviceClass.POWER),
        vol.Required(CONF_EFFICIENCY, default=90): _number(50, 110, "%", 0.1),
        vol.Required(CONF_USED_FOR_LIGHT, default=True): BooleanSelector(),
        vol.Optional(CONF_HORIZON): TextSelector(TextSelectorConfig(multiline=True)),
    }
)
FACADE_SCHEMA = vol.Schema(
    {
        vol.Required(CONF_NAME): TextSelector(),
        vol.Required(CONF_AZIMUTH): _number(0, 360, "°"),
        vol.Required(CONF_TILT, default=90): _number(0, 90, "°"),
    }
)


def _plant_errors(user_input: dict[str, Any]) -> dict[str, str]:
    given = [key for key in _CURTAILMENT if user_input.get(key)]
    if given and len(given) < len(_CURTAILMENT):
        return {"base": "curtailment_incomplete"}
    if user_input.get(CONF_SEASON) and not user_input.get(CONF_SUMMER_STATES):
        return {CONF_SUMMER_STATES: "summer_states_missing"}
    return {}


def _energy_errors(user_input: dict[str, Any]) -> dict[str, str]:
    for one, *each in _BOTH_WAYS:
        given = [key for key in each if user_input.get(key)]
        if given and user_input.get(one):
            return {one: "one_or_two"}
        if len(given) == 1:
            return {next(key for key in each if key not in given): "other_way_missing"}
    for number, entity in _EITHER:
        if user_input.get(number) is not None and user_input.get(entity):
            return {number: "number_or_sensor"}
    if (since := user_input.get(CONF_PLANT_SINCE)) and (
        since > dt_util.now().date().isoformat()
    ):
        return {CONF_PLANT_SINCE: "not_yet"}
    return {}


def _station_errors(
    hass: HomeAssistant, user_input: dict[str, Any], stored: str | None = None
) -> dict[str, str]:
    """A station that is chosen has to measure in W/m² (ADR-0010).

    The selector only filters what its own list shows. A station that is
    already ``stored`` must not keep anybody from changing another option.
    """
    station = user_input.get(CONF_STATION)
    if station in (None, stored) or (state := hass.states.get(station)) is None:
        return {}
    unit = state.attributes.get(ATTR_UNIT_OF_MEASUREMENT)
    if unit in (None, UnitOfIrradiance.WATTS_PER_SQUARE_METER):
        return {}
    return {CONF_STATION: "station_unit"}


def _surface_errors(user_input: dict[str, Any]) -> tuple[dict[str, str], str]:
    """Return the errors and the offending horizon line."""
    if user_input.get(CONF_PEAK_POWER, 0) < MIN_PEAK_POWER:
        return {CONF_PEAK_POWER: "peak_power_too_small"}, ""
    if not user_input.get(CONF_POWER) and not user_input.get(CONF_PANEL_ENTITIES):
        return {"base": "no_power"}, ""
    try:
        parse_horizon(user_input.get(CONF_HORIZON))
    except HorizonError as err:
        return {CONF_HORIZON: "horizon_invalid"}, str(err)
    return {}, ""


class IntegrationConfigFlow(ConfigFlow, domain=DOMAIN):
    """Set up the plant. The location comes from Home Assistant."""

    VERSION = 1
    # 2: panels with an id and a label (panels.py, async_migrate_entry).
    # 3: labels with the whole number of the sensor.
    MINOR_VERSION = 3

    async def async_step_user(
        self, user_input: dict[str, Any] | None = None
    ) -> ConfigFlowResult:
        """Ask for the optional sensors of the plant."""
        errors: dict[str, str] = {}
        if user_input is not None and not (
            errors := _plant_errors(user_input)
            or _station_errors(self.hass, user_input)
        ):
            return self.async_create_entry(
                title="Bright Side", data={}, options=user_input
            )
        return self.async_show_form(
            step_id="user",
            data_schema=self.add_suggested_values_to_schema(USER_SCHEMA, user_input),
            errors=errors,
        )

    @staticmethod
    @callback
    def async_get_options_flow(config_entry: ConfigEntry) -> OptionsFlow:
        """Return the options flow."""
        return IntegrationOptionsFlow()

    @classmethod
    @callback
    def async_get_supported_subentry_types(
        cls, config_entry: ConfigEntry
    ) -> dict[str, type[ConfigSubentryFlow]]:
        """Surfaces measure light, facades receive it."""
        return {SUBENTRY_SURFACE: SurfaceFlow, SUBENTRY_FACADE: FacadeFlow}


class IntegrationOptionsFlow(OptionsFlow):
    """Change options after setup; the update listener reloads the entry."""

    def __init__(self) -> None:
        """Hold the steps before while the next one is asked."""
        self._options: dict[str, Any] = {}
        self._energy: dict[str, Any] = {}
        # What the forms about the energy are opened with.
        self._shown: dict[str, Any] = {}

    async def async_step_init(
        self, user_input: dict[str, Any] | None = None
    ) -> ConfigFlowResult:
        """Show the options, and lead to what has steps of its own."""
        errors: dict[str, str] = {}
        stored = self.config_entry.options.get(CONF_STATION)
        if user_input is not None and not (
            errors := _plant_errors(user_input)
            or _station_errors(self.hass, user_input, stored)
        ):
            self._options = dict(user_input)
            # Not in this form, so it must not get lost with it.
            if energy := self.config_entry.options.get(CONF_ENERGY):
                self._options[CONF_ENERGY] = energy
            if self._options.pop(CHANGE_ENERGY):
                self._shown = dict(energy or await self._async_suggested())
                return await self.async_step_house_grid()
            return await self._async_last_step()
        return self.async_show_form(
            step_id="init",
            data_schema=self.add_suggested_values_to_schema(
                OPTIONS_SCHEMA, user_input or self.config_entry.options
            ),
            errors=errors,
        )

    async def _async_last_step(self) -> ConfigFlowResult:
        """Store the options, after asking for the weather entity if one is needed."""
        # Another source drops the weather entity: it is not in the first form.
        if self._options.get(CONF_FORECAST_SOURCE) == SOURCE_METEOSWISS:
            return await self.async_step_meteoswiss()
        return self.async_create_entry(data=self._options)

    # --- House, grid, battery and prices (ADR-0015) -------------------------

    async def _async_suggested(self) -> dict[str, Any]:
        """What is known elsewhere, to fill in the forms the first time."""
        found = await async_suggestions(self.hass)
        if percent := self._options.get(CONF_BATTERY_SOC):
            found[CONF_BATTERY_PERCENT] = percent
        return found

    def _energy_form(
        self,
        step: str,
        schema: vol.Schema,
        user_input: dict[str, Any] | None,
        errors: dict[str, str] | None = None,
        placeholders: dict[str, str] | None = None,
    ) -> ConfigFlowResult:
        shown = self._shown if user_input is None else user_input
        return self.async_show_form(
            step_id=step,
            data_schema=self.add_suggested_values_to_schema(schema, shown),
            errors=errors,
            description_placeholders=placeholders,
        )

    async def async_step_house_grid(
        self, user_input: dict[str, Any] | None = None
    ) -> ConfigFlowResult:
        """Ask for the sensors of house and grid."""
        errors: dict[str, str] = {}
        if user_input is not None and not (errors := _energy_errors(user_input)):
            self._energy = dict(user_input)
            return await self.async_step_battery()
        return self._energy_form("house_grid", HOUSE_GRID_SCHEMA, user_input, errors)

    async def async_step_battery(
        self, user_input: dict[str, Any] | None = None
    ) -> ConfigFlowResult:
        """Ask for the sensors of the battery."""
        errors: dict[str, str] = {}
        if user_input is not None and not (errors := _energy_errors(user_input)):
            self._energy |= user_input
            # Showing is the default and is not stored.
            if self._energy.get(CONF_BATTERY_MODE) == BATTERY_SHOWS:
                del self._energy[CONF_BATTERY_MODE]
            if any(key.endswith("_entity") for key in self._energy):
                return await self.async_step_check()
            return await self.async_step_prices()
        return self._energy_form("battery", BATTERY_SCHEMA, user_input, errors)

    async def async_step_check(
        self, user_input: dict[str, Any] | None = None
    ) -> ConfigFlowResult:
        """Show what the sensors say, and ask what a positive value means.

        Nobody knows the sign of a sensor by heart, but everybody knows whether
        the battery is charging right now.
        """
        if user_input is not None:
            self._energy |= user_input
            return await self.async_step_prices()
        fields: dict[vol.Marker, Any] = {}
        for sensor, (key, options) in _DIRECTIONS.items():
            if not (chosen := self._energy.get(sensor)):
                continue
            # What is known of another sensor says nothing about this one.
            if chosen != self._shown.get(sensor):
                self._shown.pop(key, None)
            fields[vol.Required(key)] = SelectSelector(
                SelectSelectorConfig(options=options, translation_key=key)
            )
        return self._energy_form(
            "check",
            vol.Schema(fields),
            None,
            placeholders={"readings": self._readings()},
        )

    def _readings(self) -> str:
        """One line per chosen sensor with its value, a dash while it has none."""
        lines = []
        for key, entity in self._energy.items():
            if not key.endswith("_entity"):
                continue
            state = self.hass.states.get(entity)
            name = state.name if state else entity
            given = number_of(state)
            value = "–"
            if given is not None:
                # Plus nothing, as a turned sensor may say -0.
                value = f"{given[0] + 0.0:g} {given[1] or ''}".strip()
            lines.append(f"- {name}: **{value}**")
        return "\n".join(lines)

    async def async_step_prices(
        self, user_input: dict[str, Any] | None = None
    ) -> ConfigFlowResult:
        """Ask for the prices and the cost of the plant, then store it all."""
        errors: dict[str, str] = {}
        if user_input is not None and not (errors := _energy_errors(user_input)):
            self._energy |= user_input
            self._options.pop(CONF_ENERGY, None)
            # Nothing filled in takes it all out again.
            if self._energy:
                self._options[CONF_ENERGY] = self._energy
            return await self._async_last_step()
        return self._energy_form(
            "prices", _prices_schema(self.hass.config.currency), user_input, errors
        )

    async def async_step_meteoswiss(
        self, user_input: dict[str, Any] | None = None
    ) -> ConfigFlowResult:
        """Ask which weather entity of the MeteoSwiss integration to read."""
        if user_input is not None:
            return self.async_create_entry(data={**self._options, **user_input})
        return self.async_show_form(
            step_id="meteoswiss",
            data_schema=self.add_suggested_values_to_schema(
                METEOSWISS_SCHEMA, self.config_entry.options
            ),
        )


class _PlaneFlow(ConfigSubentryFlow):
    """Add and change one plane; the name becomes the subentry title."""

    schema: vol.Schema

    def validate(self, user_input: dict[str, Any]) -> tuple[dict[str, str], str]:
        """Return form errors and a detail for the message."""
        return {}, ""

    def finish(self, step: str, data: dict[str, Any]) -> SubentryFlowResult:
        """Store the plane; the name becomes the title."""
        title = data.pop(CONF_NAME)
        if step == "user":
            return self.async_create_entry(title=title, data=data)
        return self.async_update_and_abort(
            self._get_entry(),
            self._get_reconfigure_subentry(),
            title=title,
            data=data,
        )

    def current(self) -> dict[str, Any]:
        """What the form shows of the plane that is changed."""
        subentry = self._get_reconfigure_subentry()
        return {CONF_NAME: subentry.title, **subentry.data}

    async def async_step_user(
        self, user_input: dict[str, Any] | None = None
    ) -> SubentryFlowResult:
        """Add a plane."""
        return self._step("user", user_input, user_input)

    async def async_step_reconfigure(
        self, user_input: dict[str, Any] | None = None
    ) -> SubentryFlowResult:
        """Change a plane."""
        return self._step("reconfigure", user_input, user_input or self.current())

    def _step(
        self,
        step: str,
        user_input: dict[str, Any] | None,
        shown: dict[str, Any] | None,
    ) -> SubentryFlowResult:
        errors: dict[str, str] = {}
        detail = ""
        if user_input is not None:
            errors, detail = self.validate(user_input)
            if not errors:
                return self.finish(step, dict(user_input))
        return self.async_show_form(
            step_id=step,
            data_schema=self.add_suggested_values_to_schema(self.schema, shown),
            errors=errors,
            description_placeholders={"detail": detail},
        )


class SurfaceFlow(_PlaneFlow):
    """Panels with the same orientation."""

    schema = SURFACE_SCHEMA

    def __init__(self) -> None:
        """Hold the form while the replace step asks about new sensors."""
        super().__init__()
        self._data: dict[str, Any] = {}
        self._added: list[str] = []
        self._removed: list[str] = []

    def validate(self, user_input: dict[str, Any]) -> tuple[dict[str, str], str]:
        """A surface needs a measurement and a readable horizon.

        A panel belongs to one surface: its readings would count twice.
        """
        errors, detail = _surface_errors(user_input)
        if errors:
            return errors, detail
        own = (
            self._get_reconfigure_subentry().subentry_id
            if self.source == "reconfigure"
            else None
        )
        used = {
            p[PANEL_ENTITY]: subentry.title
            for subentry in self._get_entry().subentries.values()
            if subentry.subentry_id != own
            for p in panels_of(subentry.data)
        }
        for entity in user_input.get(CONF_PANEL_ENTITIES, ()):
            if entity in used:
                return {CONF_PANEL_ENTITIES: "panel_in_use"}, (
                    f"{entity} ({used[entity]})"
                )
        return {}, ""

    def current(self) -> dict[str, Any]:
        """The form chooses sensors; the panels behind them are kept."""
        shown = super().current()
        panels = panels_of(shown)
        shown.pop(CONF_PANELS, None)
        shown[CONF_PANEL_ENTITIES] = [p[PANEL_ENTITY] for p in panels]
        return shown

    def finish(self, step: str, data: dict[str, Any]) -> SubentryFlowResult:
        """Turn the chosen sensors into panels, asking about replaced ones."""
        entities = list(dict.fromkeys(data.pop(CONF_PANEL_ENTITIES, ())))
        before = (
            panels_of(self._get_reconfigure_subentry().data)
            if step == "reconfigure"
            else []
        )
        known = [p[PANEL_ENTITY] for p in before]
        self._data = {**data, CONF_PANEL_ENTITIES: entities}
        self._added = [e for e in entities if e not in known]
        self._removed = [e for e in known if e not in entities]
        if self._added and self._removed:
            return self.async_show_form(
                step_id="replace", data_schema=self._replace_schema()
            )
        return self._store({})

    def _replace_schema(self) -> vol.Schema:
        labels = {
            p[PANEL_ENTITY]: p[PANEL_LABEL]
            for p in panels_of(self._get_reconfigure_subentry().data)
        }
        options = [
            SelectOptionDict(value=NEW_PANEL, label=NEW_PANEL),
            *(
                SelectOptionDict(value=e, label=f"{labels[e]}: {e}")
                for e in self._removed
            ),
        ]
        selector = SelectSelector(
            SelectSelectorConfig(options=options, translation_key="replaces")
        )
        return vol.Schema(
            {vol.Required(e, default=NEW_PANEL): selector for e in self._added}
        )

    async def async_step_replace(
        self, user_input: dict[str, Any] | None = None
    ) -> SubentryFlowResult:
        """Ask for every new sensor whether it replaces a removed one."""
        errors: dict[str, str] = {}
        if user_input is not None:
            replaces = {
                new: old for new, old in user_input.items() if old != NEW_PANEL
            }
            if len(set(replaces.values())) < len(replaces):
                errors["base"] = "replaced_twice"
            else:
                return self._store(replaces)
        return self.async_show_form(
            step_id="replace",
            data_schema=self.add_suggested_values_to_schema(
                self._replace_schema(), user_input
            ),
            errors=errors,
        )

    def _store(self, replaces: dict[str, str]) -> SubentryFlowResult:
        """Store the panels; entities of a panel that is gone go with it."""
        data = dict(self._data)
        entities = data.pop(CONF_PANEL_ENTITIES)
        if self.source != "reconfigure":
            return super().finish("user", {**data, CONF_PANELS: assign([], entities)})
        subentry = self._get_reconfigure_subentry()
        before = panels_of(subentry.data)
        panels = assign(before, entities, replaces)
        kept = {p[PANEL_ID] for p in panels}
        registry = er.async_get(self.hass)
        for panel in before:
            if panel[PANEL_ID] in kept:
                continue
            for unique_id in panel_unique_ids(subentry.subentry_id, panel[PANEL_ID]):
                if entity_id := registry.async_get_entity_id(
                    Platform.SENSOR, DOMAIN, unique_id
                ):
                    registry.async_remove(entity_id)
        return super().finish("reconfigure", {**data, CONF_PANELS: panels})


class FacadeFlow(_PlaneFlow):
    """A wall, window or roof window without panels."""

    schema = FACADE_SCHEMA
