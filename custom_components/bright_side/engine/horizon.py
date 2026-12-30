"""Horizon line of a surface: how high the surroundings stand, per azimuth."""

from __future__ import annotations

from dataclasses import dataclass


class HorizonError(ValueError):
    """The horizon text cannot be used. ``str()`` names the offending line."""


@dataclass(frozen=True, slots=True)
class Horizon:
    """Elevation of the skyline, interpolated linearly between points."""

    points: tuple[tuple[float, float], ...] = ((0.0, 0.0), (360.0, 0.0))

    def elevation(self, azimuth: float) -> float:
        """Return the skyline elevation at an azimuth."""
        azimuth %= 360
        for (a0, e0), (a1, e1) in zip(self.points, self.points[1:], strict=False):
            if a0 <= azimuth <= a1:
                return e0 + (e1 - e0) * (azimuth - a0) / (a1 - a0)
        return 0.0


FLAT = Horizon()


def parse_horizon(text: str | None) -> Horizon:
    """Read ``azimuth elevation`` pairs, one per line; ``#`` starts a comment.

    Same format as the horizon files of the Open-Meteo Solar Forecast
    integration and PVGIS-style exports: separated by blanks, a tab, a comma
    or a semicolon. Azimuths must rise. A line that does not start at 0 or
    does not end at 360 is closed around the circle, so the user does not have
    to repeat the first point.
    """
    points: list[tuple[float, float]] = []
    for number, raw in enumerate((text or "").splitlines(), start=1):
        line = raw.split("#", 1)[0].strip()
        if not line:
            continue
        fields = line.replace(",", " ").replace(";", " ").split()
        try:
            azimuth, elevation = (float(field) for field in fields)
        except ValueError:
            raise HorizonError(f"line {number}: {raw.strip()}") from None
        in_range = 0 <= azimuth <= 360 and 0 <= elevation <= 90
        if not in_range or (points and azimuth <= points[-1][0]):
            raise HorizonError(f"line {number}: {raw.strip()}")
        points.append((azimuth, elevation))
    if not points:
        return FLAT
    (first_az, first_el), (last_az, last_el) = points[0], points[-1]
    if first_az > 0 or last_az < 360:
        gap = first_az + 360 - last_az
        north = (
            last_el + (first_el - last_el) * (360 - last_az) / gap if gap else last_el
        )
        if first_az > 0:
            points.insert(0, (0.0, north))
        if last_az < 360:
            points.append((360.0, north if first_az > 0 else first_el))
    return Horizon(tuple(points))
