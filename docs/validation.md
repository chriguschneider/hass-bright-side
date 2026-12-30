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

## Known limits

- **A roof facing away from the sun is expected too high in winter** (+22 %).
  The model assumes an evenly bright sky; the real one is darker opposite the
  sun.
- **Snow** on the panels is not detected yet, unless every surface is covered.
- **One plant.** Nobody has measured this on a second one.
