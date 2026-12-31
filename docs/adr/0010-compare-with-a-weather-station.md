# ADR-0010: Compare the light with a weather station

- **Status:** Accepted
- **Date:** 2026-12-30

## Context

A wrong efficiency or horizon of a surface shifts the light the twin measures,
and nothing inside the plant shows it. A public weather station nearby measures
global radiation on its own, and `docs/validation.md` already judges the method
against one. Users who have such a station in Home Assistant (#22) should see
the same comparison, without a download of station data (ADR-0005) and without
a change to the light (ADR-0003).

## Decision

**A public option.** `station_entity`: any sensor with device class
irradiance, in W/m², from another integration. Optional, off by default. It is
read, never written, and never used for the light; it only feeds two sensors.

**Equal hours only.** A station value is the mean of the hour that ended at
the last full hour before it was reported: station values name the end of
their hour (`docs/upstream.md`) and arrive after it. The twin's global light is
integrated per hour from its readings, each reading covering the time since the
one before. An hour is compared when the station gave its value and the twin
covered all of it with valid light (`Reason.OK`, night included).

**Left out.** An hour with an invalid reading, a pause of more than 20 minutes
(the limit of ADR-0009) or a restart; a station value that was already there
when the entry started, since its hour is unknown; a station value that is not
a number or not in W/m².

**Sensors.** *Difference to the station today* and *yesterday* in %, as
(twin − station) / station over the compared hours of the local day, with the
number of hours as an attribute. Only created with a station. The hours of the
last three days are stored, so yesterday survives a restart.

## Consequences

- A station value that arrives more than an hour after its hour is filed under
  the wrong hour. How late a station integration publishes has not been
  measured yet; a dated entry in `docs/upstream.md` should follow.
- A station with a different cadence (ten minutes) is read as if hourly; the
  difference is then not meaningful. Only hourly stations are supported.
- The station has its own clouds and horizon: single days differ by several
  percent even with a correct setup (`docs/validation.md`).
- The entity ID of the station often names its place, so it is redacted in
  diagnostics.

## Amendment 2026-12-31 (#67)

Most stations in Home Assistant report more often than once an hour; read as
hourly, only one of six ten-minute values counted, under the wrong hour.

**A second public option.** `station_cadence`: `several` (default, several
times an hour) or `hourly` (once an hour, mean of the past hour). `hourly`
keeps the rule above.

**Ten-minute buckets.** Both sides are filed in ten minutes; a bucket is
compared when both covered all of it. An hourly value is compared only when the
twin covered its whole hour. The attribute `hours` is the length of all
compared time, in hours. A gap on either side leaves out only its buckets.

**Measurement time.** With `several`, a station sensor of the MeteoSwiss
integration (ADR-0007) is paired with the enabled timestamp sensor of the same
integration on its device, found through the entity registry. A value is then
the mean of the ten minutes that ended at that time (`docs/upstream.md`). The
two are written one after the other, in either order: they are read once both
were written since the last pair, and a time that is not later than the last
one filed changes nothing. Its value at the start counts, since its time is
known. Without such a sensor, a value covers the time since the report before,
up to the 20 minutes of ADR-0009; the first report after a start only marks it.

**Stored data.** The hours stored in the old form cannot be split into
buckets and are dropped once. The latest measurement time is stored with the
buckets. The measurement-time entity is not stored and not exported.

Illuminance in lux stays out: it cannot be converted to W/m² well enough for a
check. Decided by: owner (#67).
