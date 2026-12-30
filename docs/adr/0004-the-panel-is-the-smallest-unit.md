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
