# ADR-0015: House, grid, battery and prices, each of them optional

- **Status:** Accepted
- **Date:** 2027-01-02

## Context

Stage 3 of ADR-0013 shows consumption, grid, battery and money. Before anything
is drawn it has to be settled which sensors are read, what their sign means,
where prices come from, what is kept and what is calculated how. Inverters and
meters differ in all of that, and the Energy dashboard of Home Assistant already
knows part of it.

## Decision

**One option, `energy`,** holds all of it and is absent while nothing is set. It
has steps of its own in the options, behind a switch in the first form that is off
every time. So the first form still stores everything when it is sent alone, as
the page does (ADR-0012), and keeps what was set here.

**Sensors, each optional:**

| Part | Given as |
|---|---|
| House | its power |
| Grid | one signed power, or one for import and one for export |
| Battery | one signed power, or one for charging and one for discharging |
| Charge | percent |
| Usable capacity, reserve | a number or a sensor, in kWh and percent |
| Buying, selling | a number or a sensor, per kWh |
| The plant | what it cost, since when it runs |

- One sensor and two for the same thing are refused, and so is one way without the
  other: what is missing would be taken for 0.
- **What a positive value means is asked in plain words** ("When the sensor of the
  grid is above zero, the house buys / sells power"), in a step that shows what
  every chosen sensor says at that moment. Another sensor is asked about
  anew, without a default: a wrong guess looks plausible for weeks.
- **Without a sensor the house is sun + import + discharged − export − charged.**
  The sun is the sum of the panels, as everywhere in Bright Side. A battery of
  which only the charge is known makes the house unknown, not wrong.
- W or kW, Wh or kWh, and prices per MWh or in hundredths (`ct/kWh`, `Rp./kWh`)
  are converted. Other amounts are taken for the currency of Home Assistant.
- No reserve means down to 0. Everything else that is not set is unknown.

**The Energy dashboard stays what it is.** It counts kWh from meters, over years,
with costs. Bright Side needs power, minute by minute, and answers what comes
next; it does not copy meters, costs or statistics, and writes nothing there.
Where the preferences of the dashboard name a power sensor or a price, the form is
filled in with it the first time it is opened, and says so. Nothing is used before
somebody has sent the form. With two grids or two batteries nothing is suggested.

**What is kept:** per local day, in whole Wh, house, import, export, charged,
discharged, and of the house what came from the sun directly, from the battery
and from the grid; in hundredths of the currency cost, earned and saved. That is
in the file of ADR-0014, under a key of its own (`engine/energy_days.py`): an
earlier version reads the keys it knows and leaves the others alone, while a
longer row among the days would count as damaged there. With 60 panels the file
may have **600 KB** instead of 500, checked by a test.

- Every night the last 7 days that are missing are read, from the **statistics of
  five minutes**, which Home Assistant keeps for some ten days. An hourly mean of a
  signed sensor hides what went up and down within the hour. Where only that is
  left it is used.
- A day that lacks more than two hours is not known. Half a day is no day.
- With other sensors, the other direction or other rules of the calculation,
  those 7 days are read anew. Prices do not do that: a day keeps the price it was paid at.
- Older days come with a fetch of the past (amendment below).
- The usual consumption needs 35 days by the hour. They stay in memory, read after
  every start and completed every night.
- Taking everything out leaves the kept days in the file. They go with the entry.

**How it is calculated** (`engine/`, standard library only):

- **Where the power comes from** (`balance.py`): the sun carries the house first.
  What the battery took from the grid, or sold to it, in the same five minutes
  passes the house by. Parts are never negative and together never more than the
  house. When sensors give more, what came from the grid stays as the meter says,
  and sun and battery are cut alike: panels report every few minutes and before
  the losses of the inverter. What they do not explain is given to nobody.
- **The usual consumption** (`consumption.py`): shape from the same weekday of the
  last 5 weeks, height from the last 7 days (`docs/validation.md`). With fewer
  days what there is, and the answer says how many.
- **Battery and what is left over** (`reserve.py`): sun to the house, then into the
  battery, then to the grid, and back in the same order, with the greatest hourly
  power of the last 35 days as the limit. It is what happens when nobody
  interferes: an automation that sells at a good price is not foreseen. Losses are
  left out. Where the forecast or the consumption has a gap the outlook ends.
- **Money** (`money.py`): cost is import × buying price, earned export × selling
  price, saved (house − import) × buying price, hour by hour. So a battery charged
  from the grid counts against it at night and for it in the evening, and
  saved + earned is what the plant brought.
- **Paid off:** what the known days brought, plus an estimate for those since the
  start that are not known. That estimate, and about when it is paid off, take the
  money per kWh of the sun from at least 30 days and the sun of the last year from
  at least 330. Before that they are unknown: one month of summer says nothing
  about a year. Without the start nobody knows how many days are missing, so what
  is still owed is not said either.

**One command, `bright_side/energy`,** for everybody who may read the page, like
`bright_side/history`. Its form is at the top of `house_energy.py`. What is not
known is null, also when its sensor is missing, and it says what is set, what says
nothing and what has not reported for 15 minutes. It is internal and may change
with any version.

**Nothing waits on the loop.** Statistics are read in the executor of the
recorder, those of today at most once in five minutes, and the answer is put
together in another thread.

**Private** (ADR-0013): diagnostics say which of these options are set and how many
days are kept. Neither they nor the logs contain a value, a price, a date or the
name of one of these sensors.

**It reads.** No action of another integration is called.

## Consequences

- Sensors without `state_class` have no statistics and so no past; the answer names
  them. A price needs none: its states are read, as long as they are kept.
- `energy` becomes an `after_dependency`, for the suggestions only.
- A sensor that is renamed has to be chosen again, like the other sensors in the
  options.
- Tariffs that know the prices of tomorrow are not read yet; that belongs to the
  suggestion for the battery (stage 4).
- The suggestion of stage 4 can start from `reserve.py`: it is the plan it has to
  beat.

## Amendment 2027-01-02: older days (#156)

*Fetch the past* of ADR-0014 also reads house, grid and battery of the older days
the panels were measured on and that have no energies yet, month by month, the
newest first, as a pass of its own in the progress. The last 7 days stay with the
nightly read, which knows their prices. A day that is kept is never overwritten,
and the reading is that of the nightly one, a few days at a time in the executor
of the recorder.

- **Sensors for both ways.** Mostly only the hourly mean is left. With one signed
  sensor for the grid or the battery it nets what went up and down within the
  hour, so bought, sold, charged and discharged come out too small; the
  consumption of the house stays right. Such days are kept and marked *rough*,
  and the page says so in one sentence. Leaving them out would lose the
  consumption, which is right. With two sensors, or with five-minute statistics,
  a day is not marked.
- The mark is a twelfth place at the end of the day's row (`engine/energy_days.py`).
  An earlier version reads every place as a number and leaves out those it does
  not know, so a `1` there does it no harm.
- **Money** of these days stays unknown, also with a fixed price. Nobody knows
  what was paid then, a number given today may have been another one, and the
  states of a price sensor are gone after some ten days. It is never estimated.
- The file remembers the sensors a fetch got through with, under `energy_fetched`.
  Until then, and again with other sensors, `bright_side/history` says
  `energy_to_fetch` while a measured day has no energies, and the page offers the
  fetch. Days for which the sensors have no statistics are not offered for ever.
