// What the numbers mean: cells, shade and the headline of the day. Pure.

import { incidence } from './day.js';
import { cellKey } from './picture.js';

// A panel delivers clearly less below this share of the best one of its
// surface, and only while there is enough light for the comparison to mean
// something.
const WEAK_SHARE = 0.65;
export const WEAK_FROM = 50;
// Less shade than this explains nothing.
const SHADE_FROM = 0.1;

/** The cells of a surface: one per panel, or the surface as a whole. */
export function cellsOf(plant) {
  return plant.surfaces.flatMap((surface) => {
    const parts = surface.panels.length ? surface.panels : [{ ...surface, label: null }];
    return parts.map((part) => ({
      key: cellKey(surface.id, part.label),
      surface,
      label: part.label,
      power: part.power,
      rated: surface.peak_power / parts.length,
    }));
  });
}

/** The cell with the highest value of every surface: id -> { cell, value }. */
export function bestOf(cells, values) {
  const best = new Map();
  for (const cell of cells) {
    const value = values.get(cell.key) ?? 0;
    if (!best.has(cell.surface.id) || value > best.get(cell.surface.id).value) best.set(cell.surface.id, { cell, value });
  }
  return best;
}

/**
 * Panels clearly below the best one of their surface: key -> 'known' when the
 * learned shade explains it, 'weak' when it does not. Of one moment, that is no
 * finding about the panel: the card marks one only when it is weak for days.
 *
 * `blocked` is the share of the direct sun that does not arrive, as learned.
 * What is left of the best panel is the least to expect: light of the sky
 * comes on top of it.
 */
export function shadeOf(cells, watts, blocked) {
  const best = bestOf(cells, watts);
  const states = new Map();
  for (const { key, surface } of cells) {
    const own = watts.get(key);
    const top = best.get(surface.id).value;
    if (own === null || own === undefined || top < WEAK_FROM || own >= WEAK_SHARE * top) continue;
    const shade = blocked.get(key) ?? 0;
    states.set(key, shade >= SHADE_FROM && own >= WEAK_SHARE * (1 - shade) * top ? 'known' : 'weak');
  }
  return states;
}

/** Learned shade of every cell at a position of the sun, 0 where unknown. */
export function blockedAt(shading, sun) {
  if (!shading || !sun || sun.elevation <= 0) return new Map();
  const bin = `${Math.floor(sun.azimuth / shading.azimuth)}/${Math.floor(sun.elevation / shading.elevation)}`;
  return new Map(shading.panels.map((p) => [cellKey(p.surface, p.panel), p.blocked[bin] ?? 0]));
}

// How far the sun has to be in front of a panel for its shade to be measured, as
// in engine/plant.py: the cosine of the angle to the normal.
const IN_FRONT = 0.1;

/**
 * Whether the shade of a cell can be measured now, as far as the card knows:
 * the sun is above the lowest row of the map, which teaches nothing, and shines
 * on the front of the panel. Clouds only the integration knows; it refuses then.
 */
export const canAccept = ({ surface }, sun, shading) =>
  Boolean(shading && sun) && sun.elevation >= shading.elevation && incidence(sun, surface.azimuth, surface.tilt) >= IN_FRONT;

/** The sum of what is known, or null. */
export function sumOf(values) {
  const known = [...values].filter((v) => v !== null && v !== undefined);
  return known.length ? known.reduce((a, b) => a + b, 0) : null;
}

// Sun that only grazes a wall leaves it grey: nothing up to 15° above the
// plane of the wall, all of it from 60° on.
const GRAZING = Math.sin((15 * Math.PI) / 180);
const FACING = Math.sin((60 * Math.PI) / 180);
// Direct light, measured across the beam, from which the sun counts as fully
// out: twice what the WMO calls sunshine. W/m².
const FULL_SUN = 240;

/**
 * How strongly the sun is on a facade, 0 to 1.
 *
 * `cosine` is that of the sun to the normal of the facade, `beam` the direct
 * sun on it in W/m². The light of the sky is not in it, so clouds make a wall
 * grey. With an unknown beam (null) nobody knows, unless the sun does not reach
 * the wall anyway; without the sensor (undefined) only the angle counts.
 */
export function glow(cosine, beam) {
  const angle = Math.min(1, Math.max(0, (cosine - GRAZING) / (FACING - GRAZING)));
  if (beam === undefined || !angle) return angle;
  return beam === null ? null : angle * Math.min(1, Math.max(0, beam / cosine / FULL_SUN));
}

/**
 * The bar and the two texts below it: { share, left, right }, texts as
 * { key, value }. The whole bar is what was delivered plus what is still
 * expected, so it is full when the sun has set. Without a forecast there is
 * no whole, so there is no bar. For a time ahead `measured` is the part of
 * `delivered` that is no estimate, and `sure` its share of the bar.
 */
export function headline({ delivered, remaining, tomorrow, over, measured = null }) {
  if (over) {
    return {
      share: delivered === null ? null : 1,
      sure: delivered === null ? null : 1,
      left: { key: 'dayDone' },
      right: tomorrow === null ? null : { key: 'tomorrowAbout', value: tomorrow },
    };
  }
  const whole = delivered === null || remaining === null ? null : delivered + remaining;
  const part = (value) => (whole === null ? null : whole > 0 ? value / whole : 0);
  return {
    share: part(delivered),
    sure: part(measured ?? delivered),
    left: { key: measured === null ? 'delivered' : 'byThen' },
    right: remaining === null || remaining < 0.05 ? null : { key: 'toCome', value: remaining },
  };
}

/** What is read from the recorder for a plant; the same for everybody who asks about it, so that it is asked once. */
export const sensorsOf = (plant, cells) => ({
  power: cells.map((c) => c.power).filter(Boolean),
  irradiance: plant.facades.map((f) => f.irradiance).filter(Boolean),
  forecast: [plant.forecast?.today, plant.forecast?.remaining_today].filter(Boolean),
});

/**
 * Whether the day is over: after sunset; before sunrise it has not begun. While
 * the day is not there, nothing can be said about it.
 */
export const isOver = ({ day, sun, up, time }) =>
  Boolean(day) && !up && time > (sun?.set ?? (day.start + day.end) / 2);

/** What the plant delivered, from the kWh of every cell; 0 before sunrise, null while unknown. */
export function deliveredOf(kwh, { day, up, over }) {
  const delivered = sumOf(kwh.values());
  return delivered === null && day && !up && !over ? 0 : delivered;
}
