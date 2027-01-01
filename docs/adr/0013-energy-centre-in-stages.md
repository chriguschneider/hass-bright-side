# ADR-0013: Bright Side becomes the energy centre of the house, in stages

- **Status:** Accepted
- **Date:** 2027-01-01

## Context

ADR-0002 drew the line narrowly: Bright Side answers questions about the sun,
moves nothing and knows no prices. Owners ask the next questions in the same
place: does the sun cover the house, how long will the battery last, is it
better to store or to sell. Today they need templates and dashboards beside
Bright Side for that, built on its forecast. The owner accepted a proposal on
2027-01-01 that brings these answers onto the page in the sidebar. It is in the
[design document](https://chriguschneider.github.io/repo-standard/?page=bright-side&show=current).

## Decision

**New in scope.** Each part is optional and works without the others:

- a history of the plant: what was measured and what was forecast (ADR-0014),
- consumption of the house, grid and battery: measured, and expected until the
  end of tomorrow,
- prices and money: what a kWh costs and earns, what the plant brought,
- the battery: a suggestion when to store and when to sell and, as the last
  stage, carrying it out.

**Still out of scope.** Blinds, heating, wallboxes and appliances. Bright Side
says when a facade should be shaded and when power will be left over; what
happens then is up to automations and people. No trading, no contracts, no
price service of its own: prices come from a sensor or a fixed number.

**In stages.** A stage begins when the one before is released:

1. *Sun:* history, forecast, panels and shade. Reads only.
2. *Weather and setup:* facades, thresholds, setup on the page. Changes only
   the settings of Bright Side.
3. *Show energy:* consumption, grid, battery and money. Reads only.
4. *Suggest:* Bright Side says what it would do with the battery and compares
   that with what was done. Reads only.
5. *Control:* only after an ADR of its own, which names the actions that may be
   called, the limits, and what happens when something fails.

Until stage 5 the rule of ADR-0002 holds unchanged: no action of another
integration is called, except the one of ADR-0007 that only returns data.

**Only one controller.** What Bright Side may do with the battery is one setting
with three values, *show*, *suggest* and *control*. The default is *show*, and
no update ever raises it. *Control* is chosen by an administrator, who confirms
that no other automation controls the battery. How a second controller is
noticed is part of the ADR of stage 5.

**The core stays pure.** Everything that calculates (usual consumption, where
the power comes from, charge of the battery, money, the suggestion) lives in
`engine/`, with the standard library only, and can be replayed against
recordings outside of the repo. Reading sensors, statistics and prices happens
outside of `engine/`. Should Bright Side control one day, the core decides and
one module outside carries it out. Nothing else may call an action.

**Every number is measured or cited,** also a forecast of the consumption. Its
error goes into `docs/validation.md` as an aggregated figure.

**Privacy.** ADR-0002 stays. Consumption says when somebody is at home, so it
is treated like the location: it never leaves Home Assistant, and neither the
diagnostics nor the logs contain a consumption, a charge, a price or a sum of
money, only whether there is one.

**Nobody has to take part.** Without sensors for consumption, grid or battery
there is no tab *Energy*, and everything else works as before.

## Consequences

- `AGENTS.md` and ADR-0002 change with this ADR: "no prices" is gone, "read
  only" holds until the ADR of stage 5.
- The page gets new tabs, at most five: *Today*, *Solar*, *Energy*, *Weather*,
  *Setup*. A tab appears with its first content and never empty.
- Larger surface: more settings, more stored data, more to test. Each stage is
  therefore released and used before the next one begins.
- A wrong suggestion costs money, a wrong control may cost more. That is why
  comparing comes before controlling.
