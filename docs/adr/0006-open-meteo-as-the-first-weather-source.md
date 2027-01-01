# ADR-0006: Open-Meteo is the first weather source

- **Status:** Accepted
- **Date:** 2026-12-30

## Context

ADR-0005 asks for an ADR with host, cadence and attribution before a source is
implemented. Open-Meteo needs no key, covers the whole world and serves
regional models where they exist. It was measured against a public weather
station over 147 days (`docs/validation.md`, "The weather forecast").

## Decision

**One request for the whole plant.** `GET https://api.open-meteo.com/v1/forecast`
with exactly these parameters:

| Parameter | Value |
|---|---|
| `latitude`, `longitude` | the location of Home Assistant, rounded to 2 decimals |
| `minutely_15` | `shortwave_radiation,diffuse_radiation` |
| `forecast_days` | `4` |
| `timezone`, `timeformat` | `UTC`, `unixtime` |

- No `models` parameter: the default (`best_match`) was as good as the best
  single model and is the only one that works everywhere.
- No tilted irradiance, no temperature: planes, horizon and shading are
  calculated here, per panel (ADR-0004).
- A timestamp names the **end** of its 15 minutes. The source converts it to
  (start, end), so nothing after it needs to know.
- No other host. Another Open-Meteo host, model or variable needs an amendment.

**Opt-in, because the location leaves Home Assistant.** The option is *none* by
default and says in the form that the location, rounded to about one kilometre,
is sent to open-meteo.com. The sun position always uses the exact location,
which stays local. Coordinates and the request URL never appear in logs,
exceptions, attributes or diagnostics.

**Cadence.** One request per hour, at a minute that differs between
installations. After a failure the next try is 5 minutes later, then 10, 20, 40
and again hourly. A 429 waits an hour. Timeout 30 seconds. That is 24 of the
10 000 calls a day the free service allows.

**Failure.** The last forecast stays until its last interval has passed, with
its age visible. The measurement never waits for, or depends on, the forecast.
A missing value or a changed format raises; a gap is never filled with 0. The
one exception is a run of missing values at the very end, which only shortens
the forecast.

**Attribution.** Every entity that shows forecast data carries
`attribution: "Weather data by Open-Meteo.com"`, and the README links
<https://open-meteo.com/> and the licence (CC BY 4.0).

**No new dependency.** The session of Home Assistant fetches, the standard
library parses.

## Consequences

- The free service is for non-commercial use; the README says so. A key for
  the paid service is not supported yet.
- Open-Meteo keeps web server logs, which may contain coordinates, for 90 days
  according to its terms. Rounding is what limits that.
- Mixing two models was better for the next day (13.0 instead of 14.8 % per
  day) but not for the same day. The correction by the measurement comes first;
  after that, a mix may be measured again.
- In November and December the forecast of the next day misses by a third.
  Automations must be able to see the hit rate, not just the number.

## Amendment 2026-12-31 (#59)

"The last forecast stays" now holds for every failure and across a restart,
for both sources. Any exception of a fetch, not only a `SourceError`, counts
as a failure with the retries above; an unexpected one is logged once per run
of failures with its traceback, as frames and type only, because a foreign
message may carry the URL or the location. Cancellation is not caught. The
time of the fetch is stored with the intervals, so after a restart whose first
fetch fails the stored forecast shows with its true age until it has run out;
a store without that time is read without an age. A forecast whose values are
all missing raises instead of replacing the last one with nothing; both sources
trim the run at the end with one shared helper. A weather entity that is
missing, `unavailable` or `unknown` is not ready, and one predicate decides it
for the fetch and for the listener of ADR-0007. Decided by: owner (#59).

## Amendment 2027-01-01 (past forecasts)

A second host of Open-Meteo, `previous-runs-api.open-meteo.com`, may be asked for
past forecasts, each time only after an administrator agreed. Parameters and
rules: ADR-0014. The regular forecast does not change. Decided by: ADR-0014.
