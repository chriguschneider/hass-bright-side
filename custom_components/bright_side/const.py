"""Constants for Bright Side."""

from __future__ import annotations

DOMAIN = "bright_side"
# Keep in sync with manifest.json (guarded by tests/test_metadata.py).
VERSION = "0.1.0-beta.5"

MANUFACTURER = "Bright Side"

# Plant options (Settings -> Devices & services -> Bright Side -> Configure).
CONF_UPDATE_INTERVAL = "update_interval"
CONF_TEMPERATURE = "temperature_entity"
CONF_BATTERY_SOC = "battery_soc_entity"
CONF_PV_INPUT = "pv_input_entity"
CONF_INVERTER_OUTPUT = "inverter_output_entity"
CONF_SEASON = "season_entity"
CONF_SUMMER_STATES = "summer_states"
CONF_FORECAST_SOURCE = "forecast_source"
CONF_WEATHER_ENTITY = "weather_entity"
CONF_STATION = "station_entity"
CONF_STATION_CADENCE = "station_cadence"
# The page of its own (ADR-0012).
CONF_SIDEBAR = "show_in_sidebar"
# Removes the short references beside states on the page and in its pop-ups
# (ADR-0002).
CONF_NO_HUMOUR = "no_humour"

# House, grid, battery and prices (ADR-0015): one option that holds all of them,
# absent while none is set.
CONF_ENERGY = "energy"
CONF_HOUSE_POWER = "house_power_entity"
CONF_GRID_POWER = "grid_power_entity"
CONF_GRID_POSITIVE = "grid_positive"
CONF_GRID_IMPORT = "grid_import_entity"
CONF_GRID_EXPORT = "grid_export_entity"
CONF_BATTERY_POWER = "battery_power_entity"
CONF_BATTERY_POSITIVE = "battery_positive"
CONF_BATTERY_CHARGING = "battery_charging_entity"
CONF_BATTERY_DISCHARGING = "battery_discharging_entity"
CONF_BATTERY_PERCENT = "battery_percent_entity"
CONF_BATTERY_CAPACITY = "battery_capacity"
CONF_BATTERY_CAPACITY_ENTITY = "battery_capacity_entity"
CONF_BATTERY_RESERVE = "battery_reserve"
CONF_BATTERY_RESERVE_ENTITY = "battery_reserve_entity"
CONF_BUY_PRICE = "buy_price"
CONF_BUY_PRICE_ENTITY = "buy_price_entity"
CONF_SELL_PRICE = "sell_price"
CONF_SELL_PRICE_ENTITY = "sell_price_entity"
# What Bright Side does about the battery (ADR-0016): it shows it, the default
# and not stored, or suggests when to keep, sell or charge. It controls nothing.
CONF_BATTERY_MODE = "battery_mode"
BATTERY_SHOWS, BATTERY_SUGGESTS = "show", "suggest"
CONF_PLANT_COST = "plant_cost"
CONF_PLANT_SINCE = "plant_since"
# What a positive value of a sensor for both ways means.
GRID_BUYS, GRID_SELLS = "buys", "sells"
BATTERY_CHARGES, BATTERY_DISCHARGES = "charges", "discharges"

# How often the weather station reports (ADR-0010).
STATION_SEVERAL = "several"
STATION_HOURLY = "hourly"
STATION_CADENCES = (STATION_SEVERAL, STATION_HOURLY)

# Weather sources (ADR-0005). None is the default: the location only leaves
# Home Assistant after the user chose a source (ADR-0006).
SOURCE_NONE = "none"
SOURCE_OPEN_METEO = "open_meteo"
SOURCE_METEOSWISS = "meteoswiss"
FORECAST_SOURCES = (SOURCE_NONE, SOURCE_OPEN_METEO, SOURCE_METEOSWISS)

# The sun moves half a degree in two minutes; optimizers report every five.
DEFAULT_UPDATE_INTERVAL = 2  # minutes
MIN_UPDATE_INTERVAL = 1
MAX_UPDATE_INTERVAL = 15

# Subentries: every surface and every facade is one.
SUBENTRY_SURFACE = "surface"
SUBENTRY_FACADE = "facade"

CONF_AZIMUTH = "azimuth"
CONF_TILT = "tilt"
CONF_PEAK_POWER = "peak_power"
CONF_POWER = "power_entity"
# The form field for the panel sensors; stored as panels (panels.py) since
# minor version 2 of the entry.
CONF_PANEL_ENTITIES = "panel_entities"
CONF_PANELS = "panels"
# Rated power is asked in watts. Below this, 5 for 5 kWp is the likely slip: a
# single panel today is several hundred watts. A guard, not a model constant.
MIN_PEAK_POWER = 50
CONF_EFFICIENCY = "efficiency"
CONF_HORIZON = "horizon"
CONF_USED_FOR_LIGHT = "used_for_light"

# Direct sunlight on a facade in W/m² from which shading makes sense. In winter
# the sun through the window is wanted heat, so the limit is higher.
DEFAULT_THRESHOLD_SUMMER = 200
DEFAULT_THRESHOLD_WINTER = 350

# WMO definition of sunshine: direct beam above 120 W/m².
SUNSHINE_DNI = 120

# A full battery without export throttles the plant to what the house uses:
# the PV input then follows the inverter output almost exactly.
CURTAILED_SOC = 99
CURTAILED_MIN_INPUT = 250
CURTAILED_MATCH = 0.10
