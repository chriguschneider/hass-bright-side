# ADR-0009: Hit rate of the forecast

- **Status:** Accepted
- **Date:** 2026-12-30

## Context

A forecast is only worth what it hits. The plant measures every day what the
forecast promised the evening before (#16): the yield of every surface, and
whether the sun on a facade crossed the shading threshold. This adds sensors,
a stored history and a budget for it.

## Decision

**What counts as the forecast of a day.** Every refresh of the forecast keeps
its prediction for tomorrow. The last one before local midnight counts; once
the day has begun, a refresh no longer changes it.

**Yield.** The measured energy of a surface is the sum of its panels (ADR-0004),
integrated from the readings; a surface sensor steps in while a panel is silent.
The error is the measure of `docs/validation.md`: the sum of the absolute
differences over the sum of the measured values, over the last 30 days, plus
the signed error of yesterday and the signed mean (bias). The plant compares the
sum of its surfaces per day.

**Facades.** Both sides are compared as hourly means of the direct sun: a
forecast is a mean over its interval, and single readings would count every gap
in the clouds as unannounced sun. A day counts as *hit*, *missed*, *announced in
vain* or *quiet* by the brightest hour against the threshold of that day. The
sensor shows the hits among the days with sun announced or seen; quiet days are
an attribute, so a north wall in winter does not score 100 % for doing nothing.

**Left out and counted.** A day is left out when the plant was throttled in
daylight (it measured the house, not the light), when there was no forecast for
it, when a pause of more than 20 minutes falls into daylight, or when a surface
reported nothing in daylight (docs/upstream.md). Days nobody saw count as
missing too.

**Stored per surface, not per panel.** The history keeps one forecast and one
measurement per surface and facade and day: the panels are summed before they
are stored. Per panel the budget would not hold for a plant with optimizers,
and a per-panel hit rate adds nothing that the monitoring of #19 does not
already say. A day is one short string; a year of eight surfaces and eight
facades takes about 82 KB in `.storage` (budget: 100 KB, #16), checked by
`tests/test_engine_score.py`. 366 days are kept.

**Sensors, only with a weather source.** The plant and every surface get
*Forecast error yesterday* and *Forecast error 30 days* in %, every facade
*Sun forecast hit rate* in %.

## Consequences

- The first result appears two days after a source is chosen.
- A day with a restart longer than 20 minutes in daylight does not count. That
  is honest, but a plant that restarts every day never gets a score.
- The forecast is still not corrected by the measurement; this is the yardstick
  for doing so later.

## Amendment 2026-12-31 (#61)

The 20 minutes apply per surface. A surface without a value for up to 20
minutes in daylight does not spoil the day: its energy is bridged between the
readings before and after the silence. A longer silence, or a surface that
reports nothing at all, still leaves the day out. Whether the sun reached the
threshold is decided by one function, `engine.demand.reaches`, for the shading
demand, the outlook and the hit rate: both sides are rounded to whole W/m², the
precision of the stored days, so a day gets the same answer before and after a
restart. The threshold comparison of the hit rate is now `>=` like the others.

## Amendment 2026-12-30 (#13)

The forecast is now corrected by the measurement for the next six hours. The
prediction for tomorrow is taken from the uncorrected steps, so the hit rate
keeps judging the weather source. Decided by: ADR-0008 amendment (#13).

## Amendment 2027-01-01 (history)

The forecast of the evening before is also kept by the hour for the plant, in the
store of ADR-0014. The hit rate goes on using the sums stored here. Forecasts that
were recalculated later never enter it. Decided by: ADR-0014.
