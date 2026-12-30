# How good is the method?

Measured in December 2026 by replaying recorded hourly means through the
engine, outside this repo (ADR-0002). One real plant with four surfaces and a
reading per panel, 148 days from August to December, compared with the global
radiation of a public weather station a few kilometres away. The station has
its own clouds and its own horizon, so part of the difference is distance, not
error.

"Error" is the sum of the absolute differences divided by the sum of the
measured values.

## The light

| Period | Error per day | Error per hour |
|---|---|---|
| August to December | 5.3 % | 12.6 % |
| August to October | 4.2 % | 11.1 % |
| November and December | 12.9 % | 22.5 % |

How the panels of a surface are combined matters (same data, error per day):

| Combination | August to December | November and December |
|---|---|---|
| Mean, the same as one sensor for the surface | 6.7 % | 14.0 % |
| Median | 5.4 % | 12.3 % |
| **Upper quartile** (used) | **5.2 %** | **11.8 %** |
| Best panel | 5.4 % | 11.7 % |

This comparison ran in an earlier prototype, which explains the small
difference to the first table.

## A single panel

Error of the expected power of one panel per hour, light taken from the
surfaces, shading learned only from the days before:

| Surface | Horizon of the surface | Learned shading |
|---|---|---|
| Partly shaded roof, September and October | 10.8 % | 5.4 % |
| The same, November and December | 11.5 % | 7.2 % |
| Wall, September and October | 9.7 % | 8.6 % |
| The same, November and December | 13.3 % | 13.3 % |
| Roof facing away from the sun, September and October | 14.4 % | 12.4 % |
| The same, November and December | 24.8 % | 24.9 % |
| Almost flat, heavily shaded, September and October | 20.4 % | 19.2 % |
| The same, November and December | 22.3 % | 25.1 % |

So learned shading is worth it where trees or chimneys shade single panels,
and changes little elsewhere. On the almost flat, heavily shaded surface it was
slightly worse in winter.

The quantile that separates a weak panel from a shaded one was chosen on the
same data: 0.5, 0.65 and 0.8 give 8.0, 7.2 and 8.0 % on the partly shaded roof
in November and December. These figures are therefore a little optimistic.

### A darker sky opposite the sun

While the sun stands behind a plane, the plane misses the bright sky around
the sun. The expected power of panels and surfaces (not the light, ADR-0003)
takes that out of the sky it sees, with `c` the cosine of the angle between
the sun and the plane's normal, negative behind the plane:

    behind = min(max(-c / 0.1, 0), 1)
    sky    = sky_view(tilt) * (1 - min(dni / 1361, 1) * behind)
    diffuse weight = sky + albedo * (1 - sky_view(tilt))

`dni / 1361` is the anisotropy index of Hay & Davies (1980), 1361 W/m² the
solar constant. The ramp over the first 6° behind the plane avoids a jump
when the sun leaves it.

Measured 2026-12-30, error of the expected power of one panel per hour, same
plant, 148 days, bias in brackets:

| Surface | August to October, before | after | November and December, before | after |
|---|---|---|---|---|
| Roof facing away from the sun | 8.6 % (+5) | 7.6 % (+4) | 22.2 % (+19) | 13.8 % (+10) |
| Wall | 7.7 % (-1) | 7.8 % (-1) | 11.9 % (+1) | 11.9 % (+1) |
| Partly shaded roof | 5.0 % (+1) | 5.0 % (+1) | 7.0 % (+3) | 7.0 % (+3) |
| Almost flat, heavily shaded | 18.8 % (0) | 18.8 % (0) | 22.7 % (+20) | 22.7 % (+20) |

The full Hay-Davies model, which also adds light on planes facing the sun,
was worse there (wall in winter 11.9 to 17.1 %, partly shaded roof 7.0 to
12.6 %) and is not used.

## The weather forecast

Global radiation from Open-Meteo against a public weather station in
Switzerland, 147 days from August to December 2026. "Same day" is the newest
run before each hour, "day before" was calculated 24 hours earlier.

| Model | Same day, per day | Day before, per day | Same day, per hour | Day before, per hour |
|---|---|---|---|---|
| **`best_match`** (used) | 10.2 % | 14.8 % | 16.1 % | 20.8 % |
| MeteoSwiss ICON-CH2 | 10.3 % | 13.5 % | 16.6 % | 20.6 % |
| MeteoSwiss ICON-CH1 | 11.0 % | not available | 17.1 % | not available |
| ICON-EU | 11.9 % | 14.5 % | 18.0 % | 20.6 % |
| ECMWF IFS | 11.5 % | 15.0 % | 17.9 % | 21.3 % |
| GFS | 14.6 % | 16.0 % | 22.1 % | 23.5 % |
| Météo-France | 20.2 % | 17.1 % | 24.5 % | 23.7 % |
| Mean of `best_match` and ICON-CH2 | 9.9 % | 13.0 % | 15.6 % | 19.6 % |
| Yesterday repeated | – | 33.6 % | – | 39.4 % |

In November and December `best_match` misses by 23.6 % (same day) and 36.4 %
(day before) per day and forecasts 8 and 13 % too much. The diffuse share was
not checked: the station does not publish it.

### Hours split into quarters

A source with hourly means has to be split. Seven days of 15-minute values from
ICON-D2 were averaged to hours and split again:

| Split | Global | Diffuse |
|---|---|---|
| The same value four times | 14.6 % | 12.8 % |
| **In proportion to the clear sky** (used) | 9.7 % | 8.0 % |

### The next hours from the measurement

Measured 2026-12-30 (#13), hourly means of the same plant, 148 days, newest
Open-Meteo run. With `k = ghi / clear_sky_ghi` and `b = dni / clear_sky_dni`
(`engine/clearsky.py`), an interval whose middle lies `h` hours after the
measurement gets `k = k_forecast + w * (k_measured - k_forecast)`, the same
for `b`, with `w = 0.5 ** h` and `w = 0` beyond 6 hours. The horizontal beam
is capped at the global radiation, diffuse is the rest. `k_measured` and
`b_measured` are means of the valid light of the last 15 to 60 minutes;
without 15 valid minutes, or with the sun below 6°, nothing is corrected.

Error of the global radiation:

| Hours ahead | 1 | 2 | 3 | 4 | 5 | 6 |
|---|---|---|---|---|---|---|
| August to October, uncorrected | 16.0 % | 15.7 % | 16.2 % | 16.6 % | 17.2 % | 18.0 % |
| corrected | 13.7 % | 15.4 % | 16.1 % | 16.7 % | 17.3 % | 18.1 % |
| November and December, uncorrected | 38.3 % | 37.6 % | 37.2 % | 38.7 % | 40.6 % | 42.8 % |
| corrected | 27.6 % | 33.2 % | 35.6 % | 37.9 % | 40.0 % | 42.6 % |

Error of the direct beam one hour ahead: 25.1 to 20.3 % (August to October)
and 57.1 to 43.6 % (November and December). The half-life of one hour was
chosen on the same data out of 0.75, 1, 1.5, 2, 3 and 4 hours; longer ones
help the next hour in winter and hurt autumn after the second hour. Adding the
present error instead of blending towards the measured level was worse at
every horizon. The hit rate (ADR-0009) keeps judging the uncorrected forecast.

## The cautious value

Measured 2026-12-30 (#12): the global radiation forecast the day before, against
a public weather station in Switzerland, August to December 2026. Light, not
yield. The rules were run with `engine/caution.py`, each day only with what was
known the evening before, 126 days. *Turned worse*: 32 days on which the share
of the clear sky fell by more than 25 points against the day before.

| Rule | held, all days | turned worse | value / forecast |
|---|---|---|---|
| The forecast itself | 54 % | | 1.00 |
| One share for all days: 30 days, one in ten below | 84 % | 75 % | 0.82 |
| Worst of the 15 most similar forecasts of 60 days | 92 % | 88 % | 0.76 |

With three other weather models the second rule held on 81 to 83 %, the third
on 88 to 92 %. In November and December the third held on 91 % (one model: 83 %).

- The rule was picked out of about a dozen on the same days it is judged on, so
  expect a little less. `cautious_reached` counts it on the plant itself.
- Similarity was measured on a horizontal plane. For a steep surface the
  brightness also drifts with the season; within 60 days that is small.

## A weak panel

Not measured on recordings yet. Three days (the issue's own number) and "less
than half of the better panels" (the line ADR-0004 draws for a faulty panel) are
the only constants; the six sun positions that make a day sunny are a design
choice. A run over a real plant with a known fault should confirm them before
the numbers are tightened.

## The suggested efficiency

Not measured on recordings yet; on the invented plant of the tests an
efficiency of 87 % is found within 0.1 percentage points, also when 75 % is
set. The method (`engine/calibration.py`):

- A moment is clear when the light fitted over the surfaces, without the
  ceiling on the beam, has at least the beam share of the clear-sky model
  (87 %, `engine/clearsky.py`), and the model promises at least 300 W/m² of
  beam, the light the shading map learns from (ADR-0004). The share does not
  change when every efficiency is wrong by the same factor.
- A surface qualifies while the sun stands well in front of it (the same
  limit as for learning shade) and above its horizon. Panels are combined by
  their upper quartile, as for the light, so shade on a few of them does not
  count. Learned shading is not used (ADR-0004).
- Its reference is the clear-sky beam plus the sky in the measured ratio to
  the beam, at an efficiency of 100 % and the panel temperature of that light.
- An hour counts when every moment in it qualifies, with at least three. The
  suggestion is the median of the newest 60 such hours, shown from 20 on.

20 and 60 hours and the three moments are design choices. A run over a real
plant should check how far the suggestion lands from an efficiency that is
known, and how many clear hours a year delivers, before they are tightened.

## Known limits

- **The suggested efficiency is relative to the clear-sky model.** A haze that
  dims the beam and the sky alike looks clear and lowers it; a sky clearer than
  the model raises it. The median over many hours softens both, not more.
  Shade that is not in the horizon of a surface without panel readings lowers
  it as well.

- **A weak panel is only reported on a surface with at least two panels** and
  only while it still reports a value: a panel that goes silent is not counted.

- **A roof facing away from the sun is still expected too high in winter**
  (+10 %, down from +19 %). Its expected power uses a darker sky opposite the
  sun; the light itself is still solved under an evenly bright sky
  (ADR-0003).
- **The almost flat, heavily shaded surface is expected 20 % too high in
  November and December**; the darker sky does not change it.
- **Snow** on the panels is not detected yet, unless every surface is covered.
- **One plant.** Nobody has measured this on a second one.
