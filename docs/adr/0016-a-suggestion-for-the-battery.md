# ADR-0016: A suggestion when to keep, sell or charge the battery

- **Status:** Accepted
- **Date:** 2027-01-02

## Context

Stage 4 of ADR-0013 starts with a suggestion. It reads what ADR-0015 reads and
switches nothing. A wrong suggestion costs money, so no suggestion is better
than an unsure one.

## Decision

**One setting, `battery_mode`** in the option `energy`: *show* (the default, not
stored) or *suggest*. In *show* the answer of `bright_side/energy` has no part of
it. There is no third value.

**In *suggest* the answer has `suggestion`** (form at the top of
`house_energy.py`), for the box *Battery* on *Energy* and the tile on *Today*.

**The calculation** (`engine/suggest.py`, standard library only): dynamic
programming over the charge, by the hour, from now to the end of tomorrow. The
plan to beat is `reserve.py`. In an hour the battery runs by itself, keeps (does
not discharge), sells (discharges into the grid, only while the sun has nothing
over) or charges from the grid, the last two at a quarter, half, three quarters
or all of the greatest power of the last 35 days. An hour in which that changes
nothing belongs to no stretch. At most two stretches. A plan is worth:

- what `money.py` says was earned less what was paid,
- less **10 % of what goes into the store** (`LOSS`: a round trip of two
  conversions; a choice), taken at the dearest price of the hours,
- less 10 % of what is sold out of the store beyond what it does by itself,
  because what is left at the end is counted after losses and a sale has to be
  too: otherwise equal prices would already make selling look worth it,
- plus what is left above the reserve at the end, at the lowest buying price
  above zero of the hours, less the same 10 %, so that nothing is emptied only
  because the calculation ends.

**No plan both charges from the grid and sells from the battery**, in either
order: many contracts pay for feeding in only what the own sun made. It is
searched once without charging and once without selling, and the better plan is
taken.

The plan found is calculated once more without the steps of the search, and said
only when it is worth at least **0.20 of the currency and 5 %** more than the
battery by itself.

**Prices to come:** a fixed number holds for every hour. Of a sensor, the hour
that runs has its price of now. A later hour has the price the sensor itself
names for it, and only where it names none the median of the same hour of the
clock in the last 7 days, from at least 3 of them. The answer says which of the
two it was (`suggestion.prices`), and the line under the suggestion says it too.

**Prices a sensor names** (`engine/tariff.py`, standard library only) are read
from its attributes, with nothing to set up and nothing asked from the network.

- By shape, not by the name of an integration: a list of objects with a start
  and a price field, or pairs of time and price; of quarter hours, half hours or
  hours. A time without a zone is local. A list without times is not guessed at.
- **A list only counts while it agrees with the state:** its entry for now, or
  the mean of the running hour. Else it is another price or another unit. Where
  an entry has several price fields, the one that agrees is taken.
- The tolerance is half of the last decimal the state shows, at most 2 % of the
  price and at least 0.0005 of the currency per kWh: a state is often rounded.
  A choice, not measured.
- A list without now, such as the one of tomorrow, counts when it has the fields
  of a proven one and says nothing else about a time already known. Where two
  lists disagree about a time, nothing is known of it.
- Quarter hours are averaged to the hour of UTC; an hour that is not covered in
  full stays unknown.
- Unit and hundredths are converted exactly as for the state.

`bright_side/energy` carries these hours as `known`, and *Energy* draws them pale
in the chart of the prices and says what is known of tomorrow.

**No suggestion**, and one sentence why, when the consumption is not set up, the
charge, capacity or power of the battery is unknown or the charge is late, a
price is not set, an hour has neither a named price nor enough of a past, the
forecast does not reach to the end of tomorrow, or fewer than 3 days say what is
usual.

## Consequences

- Known limit: what was charged from the grid earlier the same day is not
  known to the calculation, so it can still suggest selling it.
- Where feeding in brings about what buying costs, every round through the
  battery only loses, so *keep* can be suggested at flat prices.
- It is a suggestion in words. No action is called and nothing prepares it;
  controlling needs an ADR of its own (ADR-0013).
- An automation of the owner that already moves the battery is not foreseen.
- A sensor whose state is not the price of now (an average of the day, say) has
  lists that prove nothing; the past week stands in.
- Nothing of it is stored, and what happened is not compared with it.
