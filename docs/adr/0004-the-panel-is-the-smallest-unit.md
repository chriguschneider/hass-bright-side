# ADR-0004: The panel is the smallest unit, the surface a group of panels

- **Status:** Accepted
- **Date:** 2026-12-30

## Context

Optimizers and microinverters report every panel. Trees and chimneys shade
single panels, so a horizon for the whole surface is wrong for most of them.
But many plants only report one value per string, and must work too.

## Decision

- A surface has either one power sensor or one per panel. Both can be mixed
  within a plant. With both, the panels are used and the surface sensor steps
  in when every panel is silent.
- **The light comes from surfaces, not from single panels.** The panels of a
  surface are combined by their upper quartile: shade, dirt and faults only
  ever make a panel read too low. A panel weighs in once per surface, so a
  large roof does not outvote a small wall.
- **Shading is learned per panel** (`engine/shading.py`): the sky is divided
  into bins of 10° azimuth and 6° elevation, and each bin keeps the median
  share of the beam over the last 9 sunny days on which the sun passed it. Two
  days are needed before a bin counts. Until then the surface's horizon
  applies.
- The learned map changes what a panel is *expected* to deliver (shading,
  performance, later the forecast). It does not feed back into the light:
  learning from the light and correcting the light with the result would let
  errors confirm themselves.
- A panel that delivers less than half of the diffuse light is faulty or
  covered. That is not learned as shade.

## Consequences

Measured on a real plant (`docs/validation.md`): using single panels lowers
the daily error of the light from 6.7 to 5.3 %, and learned shading halves the
error of the expected power per panel on a roof with partial shade. On
surfaces without partial shade it gains nothing. The map takes a season to
fill, because the sun visits each bin only on some weeks of the year. It is
stored in `.storage` and removed with the entry.

## Amendment 2026-12-30

Calculating every panel on its own is the **default**, not an option next to
others. Decided by: owner.

- The setup form asks for the panel sensors first and recommends them. One
  sensor for the whole surface is the fallback for plants without a reading
  per panel.
- Such a surface is calculated as one panel under its own ID: it takes the
  same path, learns its shading as a whole and gets a shading sensor. There is
  one calculation, not a second one for surfaces.
- Everything that is added later (yield forecast, hit rate, monitoring) is
  calculated per panel and summed up to the surface and the plant. A
  calculation that only knows the surface needs a reason in its ADR.
- The rules above stay: the panels of a surface still give one reading for the
  light, and learned shading does not feed back into it.

## Amendment 2026-12-31 (#58)

A panel has an identity of its own, not its sensor's. Decided by: owner (#58).

- A surface stores its panels as `{id, entity_id, label}` (`panels.py`). The
  `id` is generated when the panel is added; it is part of the unique IDs of
  the panel's entities and keys the learned shading and the weak-panel
  monitor. The `label` is given once, is unique within the surface, and names
  the panel everywhere a user reads it: entity names, the `panels` attribute
  of the forecast (ADR-0008) and the weak-panel sensor.
- A sensor renamed in the entity registry is followed: only `entity_id`
  changes. When a surface is changed and panels were both removed and added,
  the form asks for each new sensor whether it replaces a removed panel. A
  replacement keeps id, label and everything learned; a panel that is removed
  and not replaced loses its entities and its learned data.
- A panel sensor belongs to one surface; the form refuses it in a second one.
- Entries written before (minor version 1, a list of entity IDs) are migrated:
  the id of such a panel is its old entity ID, and its label the one it had,
  made unique where two were the same. Unique IDs, entity IDs, history and
  everything learned keep their keys. The id is opaque from then on and does
  not follow a renamed sensor.

## Amendment 2026-12-31 (#60)

What was learned belongs to the surface as it was when it was learned.
Decided by: owner (#60).

- The store keeps, per surface, the azimuth, tilt, rated power of one panel
  and efficiency the learned data rests on (`learned_with`). Data without it
  counts as learned with the present values.
- A changed azimuth or tilt puts the sun into other bins under other angles:
  the shading of the surface's panels and the clear hours behind its suggested
  efficiency start over.
- A changed rated power or efficiency would allow converting the map, if the
  expected power stayed within 2 % of a map learned anew. It does not: a
  shaded bin holds mostly sky light, which does not scale with the beam share,
  and the surface's own light enters the solved light. On the invented plant
  of `tests/test_engine_carry_over.py` a converted map is 4 to 27 % off, and
  still 8 % for a change of two percentage points. So the shading starts over
  here too. The clear hours are taken at 100 % efficiency and scale exactly
  with the rated power, so they are converted; a new efficiency leaves them
  alone, and an accepted suggestion is not counted twice.
- Every section of the store is restored on its own. A section that cannot be
  read starts empty with one warning that names the section and none of its
  content; the entry loads. Before, one damaged section kept the entry in
  setup retry for good.

## Amendment 2026-12-31 (#78)

A label is the whole number of the panel's sensor, joined with dots:
`sensor.roof_panel_1_2_power` is panel "1.2", also when every panel of the
surface starts with 1. The owner's numbering is the one on the plan of the
plant, and a shortened one cannot be found there. Minor version 3 gives panels
with a label of the old rule the new one, once; every other label stays.
Decided by: owner (#78).

## Amendment 2026-12-31 (#82)

The owner may tell what the map has not learned yet. Decided by: owner (#82).

- **Accepting shade** (`ShadingMap.accept`) stores what a panel measured today
  at the present position of the sun as the two days a bin needs, in place of the days
  before. It counts at once and is outvoted by the days that follow, like any
  other value. The format of the store stays the same.
- Only a measured value can be accepted: direct sun of at least 300 W/m², sun
  6° or higher, on the same day. A panel that delivers less than half of the
  diffuse light is still a fault, not shade, also when somebody asks.
- **Learning again** forgets the map of one panel and nothing else.
- Both are WebSocket commands for administrators (`bright_side/shading/accept`,
  `/forget`), stored at once. `bright_side/shading` tells everybody which share
  is blocked per bin. Learned shading still never feeds back into the light.

## Amendment 2027-01-01 (the past, and few known positions)

- **The gain stays 1 below 30 known sun positions.** It is a quantile over the
  known positions and is applied to all of them, also to the ones nobody knows.
  If the first ones are all shaded, as on winter mornings, it fell to its lower
  limit and pulled every expectation down. Until then a panel that is a few
  percent weaker counts as slightly shaded.
- **Shade may be learned from the hourly statistics** when an administrator
  fetches the past (ADR-0014). An hour is split into twelve steps and its value
  goes to every bin the sun stood in for at least three of them. Hours that
  cannot be trusted are left out: sun below 6°, battery full, panels that do not
  match the PV input, less direct light than 300 W/m² or half of a clear sky.
- The bins, the nine days and the median stay. What was learned live is newer
  and stays at the end. "Learn again" does not bring the past back.
- Learned shading still never feeds back into the light.

Measured on one plant over not quite a year (`docs/validation.md`).

## Amendment 2027-01-02 (#143)

An accepted shade wins over the past. Decided by: owner (#143).

- A bin that was accepted (#82) is marked and takes nothing from the statistics
  of the past. Two accepted days would otherwise be outvoted by up to seven
  older ones. All other bins of the panel are filled.
- What is measured live afterwards still changes the bin. "Learn again" removes
  the mark with the rest.
- The mark is one more key in the stored bin, which earlier versions pass over.
  They drop it when they save. Shade accepted before it existed has none.

## Amendment 2027-01-02 (what the past leaves alone, #165)

The past is learned only from days before Bright Side was added. "Learn again"
and accepted shade keep it out of a panel or bin only if they were used with
0.1.0-beta.4 or later: earlier versions left no mark. Decided by: owner (#165).
