# ADR-0008: Forecast energy as sensors and for the Energy dashboard

- **Status:** Accepted
- **Date:** 2026-12-30

## Context

`engine/forecast.py` turns a weather forecast into the mean power of every
panel per interval (ADR-0004, #10). Users need that as energy of a day, and
Home Assistant's Energy dashboard can show a production forecast of any
integration that offers one (#11). This adds sensors and a public interface
towards Home Assistant.

## Decision

**Sensors, only while a weather source is chosen.** The plant and every surface
get *Forecast energy today*, *remaining today* and *tomorrow* in kWh (device
class `energy`, no state class: a forecast is not a meter). The plant is the
sum of the surfaces, a surface the sum of its panels.

**Panels get no forecast entities.** Their values are the attribute `panels`
of the surface sensors, keyed like the panel sensors. Three entities per panel
would multiply the entity count of a plant with optimizers.

**Days are local days.** *Remaining today* counts from now: a step that has
begun counts with its rest. It is 0 after sunset.

**A gap is unknown, not 0** (ADR-0006): a day whose daylight the forecast does
not fully cover is unknown. A gap while the sun is below the horizon counts as
0, because it is: a forecast that starts at midnight UTC misses the first hour
of a local day in Central Europe, at night. When a new forecast starts later
than the last one, the last day of the old one is kept so the morning of the
local day is not lost.

**Energy dashboard:** `energy.py` provides `async_get_solar_forecast`, which
returns `{"wh_hours": {start of the hour in ISO 8601: Wh}}` for the whole plant,
the format of `SolarForecastType` in
`homeassistant/components/energy/types.py`. It returns `None` while there is no
forecast that has not run out.

**Attribution:** every forecast sensor carries the attribution of its source.

**Calculated on the loop, hourly.** The steps are recalculated after every
refresh of the forecast, where the measurement also writes the shading maps;
a few hundred steps take milliseconds. The days are summed at every update of
the measurement.

## Consequences

- The forecast is not yet corrected by the measurement.
- The learned shading enters the forecast with an hour's delay at most.
- A dashboard that wants a single panel reads the attribute, or a template
  sensor.

## Amendment 2026-12-30 (#13)

The forecast is now corrected by the measurement (`engine/nowcast.py`, figures
in `docs/validation.md`). The steps of the source are still calculated after
every refresh; at every update of the measurement, the intervals of the next
six hours are calculated again from the corrected radiation and replace those
steps. That is a few dozen steps, on the loop like before. The sensors and the
Energy dashboard show the corrected forecast. Decided by: owner (#13).

## Amendment 2026-12-30 (#12)

**Power curve.** *Forecast energy today* and *tomorrow* of the plant and of
every surface carry the attribute `watts`: mean power in W per quarter hour of
the local day, keyed by the start of the quarter in ISO 8601 with its UTC
offset. On the day the clock changes the day has 92 or 100 quarters and every
key stays distinct. A coarser source is spread over its quarters; a quarter not
fully covered in daylight is left out, never 0 (ADR-0006). The curve is
calculated once per update in the coordinator, from the corrected steps, and is
excluded from the recorder: about a hundred values rewritten at every update
would only fill the database.

**Cautious value.** The same two sensors carry `cautious` in kWh, a share of
the forecast of that day: of the 15 days out of the last 60 whose forecast was
as bright, the worst one decides (`engine/caution.py`). How bright a forecast
is, is its yield against the clear-sky light of its date. One share for all days
was tried first and rejected by the owner: it promised nine days in ten and held
on 84 %, and on 75 % when the weather turned worse (docs/validation.md). The
share is not capped at 1. Below 20 scored days it is unknown.

`cautious_reached` is how often the value would have held on the last 60 days,
`cautious_days` how many could be judged. Each day is judged only by what was
known the evening before, from the days ADR-0009 stores anyway; it is unknown
below ten judged days. Decided by: owner (#12, 2026-12-30).

## Amendment 2026-12-31 (#58)

The keys of the attribute `panels` are the labels of the panels (ADR-0004,
amendment #58). A label is given once and never changes, also when another
panel is added or a sensor is renamed or replaced, so a template that reads
`panels["3"]` keeps working. Before, the keys were derived from what differs
between the entity IDs and could change, or collide, when a panel was added.
Decided by: owner (#58).
