// What the numbers mean: cells, shade and the headline of the day. Pure.

import { cellKey } from './picture.js';

// A panel delivers clearly less below this share of the best one of its
// surface, and only while there is enough light for the comparison to mean
// something.
const WEAK_SHARE = 0.65;
const WEAK_FROM = 50;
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
 * learned shade explains it, 'weak' when it does not.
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

/** The sum of what is known, or null. */
export function sumOf(values) {
  const known = [...values].filter((v) => v !== null && v !== undefined);
  return known.length ? known.reduce((a, b) => a + b, 0) : null;
}

/**
 * The bar and the two texts below it: { share, left, right }, texts as
 * { key, value }. The whole bar is what was delivered plus what is still
 * expected, so it is full when the sun has set. Without a forecast there is
 * no whole, so there is no bar.
 */
export function headline({ delivered, remaining, tomorrow, over }) {
  if (over) {
    return {
      share: delivered === null ? null : 1,
      left: { key: 'dayDone' },
      right: tomorrow === null ? null : { key: 'tomorrowAbout', value: tomorrow },
    };
  }
  const whole = delivered === null || remaining === null ? null : delivered + remaining;
  return {
    share: whole === null ? null : whole > 0 ? delivered / whole : 0,
    left: { key: 'delivered' },
    right: remaining === null ? null : { key: 'toCome', value: remaining },
  };
}
