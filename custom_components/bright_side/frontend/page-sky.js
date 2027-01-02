// The learned shade of a panel as a map of the sky: across the direction of
// the sun, up its height. Pure.

import { incidence, sunAt } from './day.js';

const MINUTE = 60_000;
// As in engine/plant.py: lower or flatter light teaches nothing.
const LEARN_COS = 0.1;
// Less than this is called no shade, as on the card.
const SHADE_FROM = 0.1;
// The steps in which the hours of a day are looked at.
const STEP = 10 * MINUTE;

/**
 * The positions at which a surface can learn: Set of "azimuth/elevation".
 *
 * Every place the sun passes within a year, high enough and in front of the
 * surface. Without it nobody could tell "not learned yet" from "never there".
 */
export function reachOf({ azimuth: plane, tilt }, latitude, grid) {
  const reach = new Set();
  const start = Date.UTC(2026, 0, 1);
  for (let day = 0; day < 365; day += 7) {
    for (let minute = 0; minute < 1440; minute += 10) {
      const sun = sunAt(start + (day * 1440 + minute) * MINUTE, latitude, 0);
      if (sun.elevation < grid.elevation || incidence(sun, plane, tilt) < LEARN_COS) continue;
      reach.add(`${Math.floor(sun.azimuth / grid.azimuth)}/${Math.floor(sun.elevation / grid.elevation)}`);
    }
  }
  return reach;
}

/**
 * The part of the sky all maps share: { first, columns, rows }. Directions
 * run clockwise from left to right, with the equator in the middle, as
 * somebody sees them who looks at the sun.
 */
export function frameOf(reaches, latitude, grid) {
  const around = Math.round(360 / grid.azimuth);
  const begin = latitude < 0 ? around / 2 : 0;
  const places = reaches.flatMap((reach) => [...reach]).map((key) => key.split('/').map(Number));
  if (!places.length) return { first: begin, columns: around, rows: 1, around };
  const columns = places.map(([a]) => (a - begin + around) % around);
  const first = Math.min(...columns);
  return {
    first: (first + begin) % around,
    columns: Math.max(...columns) - first + 1,
    rows: Math.max(...places.map(([, e]) => e)) + 1,
    around,
  };
}

/** Cells of one map: [{ column, row, blocked }], null where nothing is known. */
export function mapOf(blocked, reach, frame) {
  const keys = new Set([...reach, ...Object.keys(blocked)]);
  return [...keys].map((key) => {
    const [azimuth, row] = key.split('/').map(Number);
    return { column: (azimuth - frame.first + frame.around) % frame.around, row, blocked: blocked[key] ?? null };
  }).filter((c) => c.column < frame.columns && c.row < frame.rows);
}

const COMPASS = ['north', 'east', 'south', 'west'];

/** A direction as the letters of the card: ['south', 'west'] for 225°. */
export function lettersOf(azimuth) {
  const eighth = Math.round(azimuth / 45) % 8;
  if (eighth % 2 === 0) return [COMPASS[eighth / 2]];
  // North and south come first, whatever the order around the compass.
  return [[0, 1], [2, 1], [2, 3], [0, 3]][(eighth - 1) / 2].map((i) => COMPASS[i]);
}

/**
 * What a map says in numbers: { known, of, shaded, strongest }, `strongest`
 * as { blocked, azimuth, low, high } in degrees or null.
 */
export function summaryOf(blocked, reach, grid) {
  const places = Object.entries(blocked);
  const shaded = places.filter(([, share]) => share >= SHADE_FROM);
  const top = shaded.reduce((a, b) => (b[1] > (a?.[1] ?? 0) ? b : a), null);
  const [azimuth, elevation] = top ? top[0].split('/').map(Number) : [];
  return {
    known: places.length,
    of: new Set([...reach, ...Object.keys(blocked)]).size,
    shaded: shaded.length,
    strongest: top && {
      blocked: top[1],
      azimuth: (azimuth + 0.5) * grid.azimuth,
      low: elevation * grid.elevation,
      high: (elevation + 1) * grid.elevation,
    },
  };
}

/**
 * When a panel is in a learned shade between `from` and `to`: at most two
 * spans [start, end] in milliseconds, the longest ones, in the order of the
 * day. `blocked` is the map of the panel. A position nobody has learned is not
 * called shade, so such a gap parts two spans.
 */
export function hoursOfShade(blocked, { azimuth: plane, tilt }, grid, { latitude, longitude }, { from, to }) {
  const spans = [];
  for (let time = from; time < to; time += STEP) {
    const sun = sunAt(time, latitude, longitude);
    if (sun.elevation < grid.elevation || incidence(sun, plane, tilt) < LEARN_COS) continue;
    if (!(blocked[`${Math.floor(sun.azimuth / grid.azimuth)}/${Math.floor(sun.elevation / grid.elevation)}`] >= SHADE_FROM)) continue;
    const last = spans.at(-1);
    if (last?.[1] === time) last[1] = time + STEP;
    else spans.push([time, time + STEP]);
  }
  return spans.sort((a, b) => b[1] - b[0] - (a[1] - a[0])).slice(0, 2).sort((a, b) => a[0] - b[0]);
}
