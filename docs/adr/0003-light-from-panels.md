# ADR-0003: Direct and diffuse light by least squares over the surfaces

- **Status:** Accepted
- **Date:** 2026-12-30

## Context

A light sensor reports one number for sun and sky together. Shading needs the
sun alone: a bright overcast sky must not close the blinds. Surfaces that face
different ways see the same sun and sky under different angles, so their
readings can be separated.

## Decision

- Solve `poa = DNI·cos(incidence) + DHI·sky_view + albedo·GHI·ground_view` for
  DNI and DHI by least squares over all surfaces used for light
  (`engine/light.py`). The sky is isotropic, the albedo 0.2.
- **Efficiency is an input, never part of the fit.** Fitting it as well is
  degenerate: scaling every efficiency by c and the light by 1/c fits equally
  well, and the solution drifts to impossible values.
- **No circumsolar sky model inside the solver.** It feeds back on itself.
- DNI is limited to what the clearest air lets through (`max_dni` in
  `engine/clearsky.py`, see the amendment of #76). When a limit is hit, DHI is solved again against the limited DNI.
- When no surface sees the sun, DNI is 0 and only DHI is solved.
- When all surfaces see sun and sky in the same proportion (an east/west roof
  at noon), the answer is "unknown" with the reason `geometry`, not a guess.
- **Facades get the direct beam only.** Every wall sees half the sky whichever
  way it faces, so the diffuse part is the same for all of them and hides
  which one the sun is on.
- Consumers learn whether to trust the light from `irradiance_valid` and its
  `reason`. Shading demand holds its last state meanwhile; it never falls back
  to "no sun".

## Consequences

At least two surfaces with clearly different orientation and their own power
reading are required. Snow on the panels and a throttled inverter make the
light unusable; both have to be detected, not averaged away. A surface facing
away from the sun reads too bright in winter, because the real sky is darker
on that side (`docs/validation.md`).

## Amendment 2026-12-30 (#18)

The efficiency stays an input. A diagnostic sensor per surface *suggests* one,
and nothing applies it. It does not fit the efficiency together with the light:
the beam of the reference comes from the clear-sky model, and from the measured
light only the ratio of sky to beam in clear hours, which is the same for every
efficiency as long as all are wrong by the same factor. Method and limits:
`engine/calibration.py`, `docs/validation.md`. Decided by: owner (issue #18).

## Amendment 2026-12-31 (#76)

The limit on DNI was 102 % of the Meinel clear-sky value. That is less than an
ordinary sunny day delivers, by a third with the sun near the horizon and by a
few per cent at 50°. The beam above the
limit was then explained as sky, which made the global light far too high and
the sun on the facades too low.

- The limit is a curve of its own, taken from the brightest measurements of 83
  weather stations, not a margin on a usual clear sky.
- The usual clear sky (clear-sky index, calibration, correction of the next
  hours) follows the same stations instead of Meinel.
- What was learned from the light before starts over once: shading, weak panels
  and calibration. `light_model` in the store says which light it rests on. The
  hit rate keeps its past days, so for 30 days it mixes facades measured with
  both.

Removing the limit altogether was measured as well and is worse at high sun.
Numbers: `docs/validation.md`. Decided by: owner (issue #76).
