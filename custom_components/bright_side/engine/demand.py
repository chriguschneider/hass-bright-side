"""Does the sun alone call for shading?"""

from __future__ import annotations

# Switch off only once the light has fallen to 75 % of the threshold. Without
# this dead band a cloud edge near the threshold toggles on every update.
RELEASE_SHARE = 0.75


def reaches(value: float, threshold: float) -> bool:
    """Did the sun reach the threshold? The one rule for demand, outlook and hit rate.

    Both sides are rounded to whole W/m², the precision the hit rate stores
    (ADR-0009): a day then gets the same answer before and after a restart.
    """
    return round(value) >= round(threshold)


def shading_demand(value: float | None, threshold: float, previous: bool) -> bool:
    """Schmitt trigger; holds the previous answer while there is no value.

    Falling back to "no sun" on missing data would open every blind whenever a
    sensor drops out. Debouncing over time is left to the automation that
    moves the blind: two delays in series would only add up.
    """
    if value is None:
        return previous
    return reaches(value, threshold * (RELEASE_SHARE if previous else 1))
