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
| August to December | 5.6 % | 11.8 % |
| August to October | 4.7 % | 10.8 % |
| November and December | 11.7 % | 18.7 % |

How the panels of a surface are combined matters (same data, error per day):

| Combination | August to December | November and December |
|---|---|---|
| Mean, the same as one sensor for the surface | 6.7 % | 14.0 % |
| Median | 5.4 % | 12.3 % |
| **Upper quartile** (used) | **5.2 %** | **11.8 %** |
| Best panel | 5.4 % | 11.7 % |

This comparison ran in an earlier prototype with the lower limit on the beam
(next section), which explains the difference to the first table.

### How bright the sun can be

Measured 2026-12-31 (#76). 83 public weather stations in Switzerland, 278 to
3129 m, measure global and diffuse radiation. One year (2026) of ten-minute
values, only sections with full sunshine: 834,107. The direct light is
`(global - diffuse) / sin(elevation)`. "Usual" is the median over the stations
below 1100 m of their upper quartile, "brightest" the upper decile over the
stations up to 2300 m of their 99th percentile. W/m²:

| Elevation of the sun | Usual clear sky | Model | Meinel | Brightest | Limit |
|---|---|---|---|---|---|
| 5.5° | 372 | 340 | 235 | 568 | 573 |
| 9.5° | 523 | 550 | 404 | 773 | 779 |
| 15° | 713 | 700 | 555 | 941 | 908 |
| 28° | 860 | 846 | 746 | 1038 | 1025 |
| 47.5° | 934 | 922 | 873 | 1070 | 1082 |
| 62.5° | 927 | 945 | 919 | 1049 | 1100 |

The diffuse light in the sunniest quarter of those sections, median, W/m²:

| Elevation of the sun | 5.5° | 9.5° | 15° | 28° | 47.5° | 62.5° |
|---|---|---|---|---|---|---|
| Measured | 29 | 37 | 48 | 62 | 83 | 96 |
| Model | 29 | 39 | 48 | 65 | 82 | 89 |

    usual clear sky, direct    1070 * exp(-0.11 / sin(elevation))
    usual clear sky, diffuse   95 * sqrt(sin(elevation))
    limit of the beam          1190 * exp(-0.07 / sin(elevation))

The limit before was 102 % of Meinel. On the plant, 148 days:

| | Limit before | Limit now | No limit |
|---|---|---|---|
| Light, error per hour | 12.6 % | 11.8 % | 12.9 % |
| The same, November and December | 22.3 % | 18.7 % | 18.7 % |
| Light, error per day | 5.3 % | 5.6 % | 6.4 % |
| The 37 hours in which the old limit cut the beam, sun below 15° | 43.4 % | 12.5 % | 12.5 % |
| Bias of those hours | +38 % | +1 % | +1 % |

The error per day got slightly worse from August to October (4.2 to 4.7 %): the
low limit had hidden that the light of this plant reads about 5 % too high in
clear hours, which its efficiencies decide, not the limit.

The same by the elevation of the sun, error of the light per hour. Without a
limit the error grows at high sun, which is why there still is one:

| Elevation of the sun | Limit before | Limit now | No limit |
|---|---|---|---|
| 4 to 15° | 33.0 % | 27.4 % | 27.4 % |
| 15 to 30° | 16.3 % | 14.5 % | 14.5 % |
| 30 to 45° | 9.8 % | 9.5 % | 10.8 % |
| above 45° | 7.3 % | 8.4 % | 10.3 % |

## A single panel

The tables of this section compare variants and were measured with the lower
limit on the beam (#76). With the present one, learned shading and the darker
sky (below) included:

| Surface | August to October | November and December |
|---|---|---|
| Partly shaded roof | 4.5 % (+1) | 6.9 % (+1) |
| Wall | 5.4 % (-1) | 5.4 % (+2) |
| Roof facing away from the sun | 3.3 % (0) | 6.1 % (-1) |
| Almost flat, heavily shaded | 17.6 % (-3) | 20.3 % (+13) |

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

The gain of a panel stays 1 until 30 sun positions are known. Measured on one
plant over not quite a year, every month learned only from the time before it,
the error of the expected power per panel in sunny hours over all months is
7.0 % with this limit and 8.1 % with a limit of 5. In the month where a limit
of 5 does worst, it is 8.9 % against 18.2 %. The 30 was chosen on the same
data.

### Shade learned from the past

The shade can also be learned from the hourly statistics of Home Assistant
(ADR-0004, `engine/shade_history.py`). Measured on one plant over not quite a
year. Error of the expected power per panel in sunny hours:

| Learned and checked on | Horizon only | Learned shade |
|---|---|---|
| Alternating weeks | 10.0 % | 4.4 % |
| A few other sunny days, learned only from the time before | 14.6 % | 7.3 % |

The rule: an hour is split into 12 steps, the light is solved with the average
over them, and the share of the beam goes to every bin in which the sun stood
for at least 3 steps, weighted by time. Left out are hours with the sun below
6° at half past, with a battery that reached 99 %, with panels whose sum is not
within 0.75 to 1.3 of a PV input above 300 W, and with less direct light than
300 W/m² or half of a clear sky.

Limits:

- It is one plant, and the thresholds were chosen on the same data.
- Alternating weeks are favourable, because neighbouring weeks have nearly the
  same sun. The second row is closer to what a new plant gets.
- With only a few months of statistics a new month gains nothing at first: the
  sun stands where nobody has seen it yet.
- Snow on single panels looks like shade.
- Without sensors for the PV input and the battery the checks against stale
  values and throttling are missing. That did little harm here and is open
  elsewhere. An hour in which a panel has no value is not compared with the PV
  input either, because the sum is not known.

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

With the present limit on the beam the darker sky still helps the roof facing
away from the sun (8.4 to 6.1 % in November and December) and leaves the others
as they are.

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

A source with hourly means has to be split. One year of ten-minute
values from 83 public weather stations (#76) was averaged to hours and split
again, into six parts:

| Split | Global | Diffuse |
|---|---|---|
| The same value for all parts | 12.9 % | 14.4 % |
| In proportion to the Meinel clear sky (before #76) | 9.9 % | 13.4 % |
| **In proportion to the clear sky** (used) | 9.7 % | 12.5 % |

### The next hours from the measurement

Measured 2026-12-30 (#13) with the clear sky and the limit on the beam from
before #76; the check with the present ones follows below. Hourly means of the same plant, 148 days, newest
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

Checked again 2026-12-31 (#76) at six public weather stations that measure global
and diffuse radiation, January to December 2026, one hour ahead, clear-sky curve
before and after:

| | Uncorrected | Before | Now |
|---|---|---|---|
| Global, March to October | 14.0 % | 11.7 % | 12.0 % |
| Global, November to February | 26.4 % | 20.1 % | 20.1 % |
| Direct beam, March to October | 27.2 % | 21.4 % | 21.5 % |
| Direct beam, November to February | 55.4 % | 44.6 % | 41.8 % |

`b_measured` is capped at 1.2. A cap of 1.02 gives 42.9 % for the beam in winter,
1.1 gives 42.1 %, 1.2 costs nothing. This uses measured light, not light solved
from panels.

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

## The usual consumption

How far the expected consumption of a day is from the measured one, on average per
day. One house, most of a year, every day judged only by the days before it. The
rule is in `engine/consumption.py` (ADR-0015).

| Rule | Error per day |
|---|---|
| **Shape of the same weekday of 5 weeks, height of the last 7 days** (used) | **11.4 %** |
| The last 7 days alone | 11.8 % |
| The same weekday alone | 15.7 % |

- One house. How close the single hours are is not measured.
- The first two are close: most of it is the height. The weekday matters for the
  hours.
- Not measured, but choices: a day may lack two hours, money per kWh of the sun
  needs 30 days and a year of sun 330 (`engine/balance.py`, `engine/money.py`). The
  outlook of the battery has not been compared with a real one yet, and it leaves
  out losses.

## The suggestion for the battery

Not measured. The 10 % lost between storing and taking out, the threshold of
0.20 of the currency and 5 %, and the 3 days a usual price and consumption need
are choices on the cautious side (ADR-0016). What a suggestion would really have
brought is not compared yet.

## The suggested efficiency

It should not depend on the height of the sun. Replayed with hourly means of the
plant (2026-12-31, #76), median suggestion of one roof with the sun at 20 to 30°,
30 to 45° and above 45°: 1.11, 1.02 and 0.99 with the Meinel curve, 0.99, 0.95 and
0.95 with the present one. How far it lands from an efficiency that is known is
not measured yet; on the invented plant of the tests an
efficiency of 87 % is found within 0.1 percentage points, also when 75 % is
set. The method (`engine/calibration.py`):

- A moment is clear when the light fitted over the surfaces, without the
  limit on the beam, has at least the beam share of a cloudless sky with the sun
  above 30° (87 %), and the model promises at least 300 W/m² of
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

- **A clear hour is recognised by its share of sky light**, so one surface whose
  efficiency is set about 5 points too high next to correct ones can keep all
  hours from counting (seen on the invented plant).
- **The almost flat, heavily shaded surface is expected 13 % too high in
  November and December**; the darker sky does not change it.
- **The clear-sky curves are for places below about 1100 m.** Higher up the sun
  is stronger, 10 to 20 % at 1700 to 2300 m; the limit on the beam covers that.
- **Snow** on the panels is not detected yet, unless every surface is covered.
- **One plant.** Nobody has measured this on a second one.
