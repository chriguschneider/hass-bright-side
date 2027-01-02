# Upstream facts

Measured facts about every external system this repo talks to: endpoints,
file formats, units, update cadence, limits, quirks. Agents read this file
before they touch anything that depends on an upstream, and every lookup
table or constant in the code cites a line here, a URL or a fixture.

Write what you **measured**, with the date and how (command, file), not what
a documentation page promises. When the upstream changes, add a dated entry
instead of rewriting history.

## Panel and inverter sensors in Home Assistant

- **What:** any `sensor` with device class `power`, in any power unit.
- **Cadence:** optimizers behind a Huawei inverter report about every five
  minutes, all panels within a few seconds (measured 2026-12). The coordinator
  waits for the burst to end before it calculates.
- **Quirks:** some integrations report 0 W instead of `unavailable` for a
  silent panel, and template sums count down to 0 W within milliseconds while
  Home Assistant reloads. Daylight without any power is therefore treated as
  missing data.

## MeteoSwiss (ADR-0007)

- **Station data (SMN, hourly):** the timestamp names the **end** of the hour.
  Measured 2026-12 by shifting it against a plant's own light: correlation
  0.976 with the end, 0.905 with the start.
- **Station data in Home Assistant (ten minutes):** the MeteoSwiss integration
  delivers ten-minute means of global radiation, about 5 to 15 minutes after
  the end of the ten minutes, and a sensor *Measurement time* on the same
  device that names the end of those ten minutes; both are written in the same
  update, one after the other. Source: the owner in #67, 2026-12-31, not
  measured in this repo. How Bright Side finds that sensor (the one enabled
  timestamp sensor of the integration on the station's device) is an
  assumption from the issue, not checked against the integration's code.
- **Diffuse radiation (`ods000z0`, ten minutes):** 83 of the stations deliver
  it, others carry the column but leave it empty. Counted 2026-12-31 in the
  `_recent` files. Used once, for the clear-sky curves (`docs/validation.md`).
- **Local forecast:** global (`gre000h0`) and diffuse (`ods000h0`) radiation as
  integer hourly means in W/m². The timestamp names the **end** of the hour,
  measured 2026-12-30 over 20 977 hours with light: read as the start, 2 329 of
  them would be bright with the sun below the horizon, read as the end none.
  Diffuse is never larger than global. Details in `docs/ogd.md` of the
  MeteoSwiss integration.
- **In Home Assistant:** the hourly forecast entries of the weather entity carry
  the end of the hour as `datetime`, the global value as `radiation` and the
  diffuse value as `diffuse_radiation`. The hourly forecast is an option of that
  integration and off by default.

## Open-Meteo (ADR-0006)

Measured 2026-12-30 with `curl` against `api.open-meteo.com/v1/forecast`.

- **Shape:** `minutely_15.time` is a list of unix seconds,
  `minutely_15.shortwave_radiation` and `.diffuse_radiation` are lists of the
  same length in W/m² (`minutely_15_units`). Four days are 384 rows and 8 kB.
- **Timestamp:** names the **end** of the interval, for 15 minutes and for
  hours. Proof: `terrestrial_radiation` (radiation above the atmosphere) against
  the same value from the sun position. Deviation 0.6 % if the interval ends at
  the timestamp, 9.2 % (15 minutes) and 36.4 % (hour) if it starts there. Four
  quarters ending at the full hour give the hourly value within 0.02 %.
- **15 minutes:** native from ICON-D2 in Central Europe and from the NOAA model
  in North America, interpolated from hours elsewhere (documentation).
- **Default model:** in Switzerland `best_match` returns the values of ICON-D2
  for the first two days, then coarser ICON models.
- **Missing values:** `null` at the end when a single model does not reach that
  far. `best_match` had none within 7 days.
- **Errors:** HTTP 400 with `{"error": true, "reason": "..."}`, for example for
  an unknown variable or more than 16 days.
- **Location:** the answer contains the centre of the grid cell, so
  `latitude` and `longitude` of a response identify the area and are private.
- **Limits:** 600 calls per minute, 5 000 per hour, 10 000 per day, 300 000 per
  month, non-commercial use only. This request costs 1.0
  (`X-RateLimit-Cost`). More than 10 variables or 14 days cost more
  ([terms](https://open-meteo.com/en/terms),
  [pricing](https://open-meteo.com/en/pricing), read 2026-12-30).
- **Licence:** data CC BY 4.0, link "Weather data by Open-Meteo.com" next to the
  data ([licence](https://open-meteo.com/en/licence)).
- **Privacy:** server logs may contain coordinates and are deleted after 90 days
  (terms).

## Open-Meteo, past forecasts (ADR-0014)

Measured 2027-01-01 against `previous-runs-api.open-meteo.com/v1/forecast`.

- **Shape:** `hourly.time` is a list of unix seconds with `timeformat=unixtime`;
  `shortwave_radiation_previous_day1` and `diffuse_radiation_previous_day1` are
  lists of the same length in W/m² (`hourly_units`). Hours only were measured.
- **Timestamp:** names the **end** of the hour, as in the regular forecast.
  `terrestrial_radiation` of ten days in June against the same value from the sun
  position: 1.0 % off if the hour ends at the timestamp, 21 % if it starts there.
- **How far back:** `best_match` from 2024-01-19 12:00 UTC on,
  `meteoswiss_icon_ch2` from 2025-07-04 00:00 UTC on. Hours before that are
  `null`, not an error. After it there was no gap until mid-June 2024 and
  mid-September 2025, the ends of the two spans that were read.
- **Outside of the area of the model:** `meteoswiss_icon_ch2` answers with
  `{"error": true, "reason": "No data is available for this location"}`.
- **Cost:** a month with two variables costs 1.0 call (`X-RateLimit-Cost`), 98
  days 1.4, a year 5.2.

Measured 2027-01-02 with `curl`, for the place of the invented plant in
`tests/synthetic.py`:

- **Outside of the area of the model:** the answer above comes with HTTP 400.
- **`end_date`:** up to 15 days ahead. After that HTTP 400 with
  `Parameter 'end_date' is out of allowed range from … to …`, so the running
  month cannot be asked for to its end.
- **How far back:** where `best_match` begins depends on the place. Here the
  first value is that of 2024-03-06 16:00 UTC.
- **Cost:** 32 days with two variables cost 1.0 call as well.
