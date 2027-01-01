// The verdict on the panels: which ones need a look today. Pure.
//
// The card marks a panel that is weak at this moment. A cloud can do that, so
// the page looks at the whole day in quarters of an hour and asks for half an
// hour of it. What the card marks right now is always part of the answer: two
// pictures next to each other must not contradict each other.

import { STEP_MINUTES, sunAt } from './day.js';
import { cellKey } from './picture.js';
import { bestOf, shadeOf, sumOf, WEAK_FROM } from './values.js';

const STEPS = 15 / STEP_MINUTES;
const STEP = STEP_MINUTES * 60_000;
// Quarters of an hour: half an hour is more than a passing cloud.
const ENOUGH = 2;
// Degrees above the horizon from which every panel should have a value.
const AWAKE = 10;

/**
 * Learned shade of every cell at a position of the sun. A position nobody has
 * learned yet counts like the darkest known one beside it: the shadow of a
 * chimney does not end where the grid of the map does.
 */
function shadeAround(shading, { azimuth, elevation }) {
  if (!shading || elevation <= 0) return new Map();
  const columns = Math.round(360 / shading.azimuth);
  const [a, e] = [Math.floor(azimuth / shading.azimuth), Math.floor(elevation / shading.elevation)];
  return new Map(shading.panels.map(({ surface, panel, blocked }) => {
    const own = blocked[`${a}/${e}`];
    if (own !== undefined) return [cellKey(surface, panel), own];
    const beside = [-1, 0, 1].flatMap((i) => [-1, 0, 1].map((k) => blocked[`${(a + i + columns) % columns}/${e + k}`] ?? 0));
    return [cellKey(surface, panel), Math.max(...beside)];
  }));
}

/** What every quarter of an hour of the day says about the panels. */
function dayOf(cells, day, shading, { latitude, longitude }) {
  const quarters = new Map();
  const weak = new Map();
  const seen = new Set();
  for (let step = 0; step + STEPS <= (day?.steps ?? 0); step += STEPS) {
    const means = new Map(cells.map((cell) => {
      const known = (day.series[cell.power] ?? []).slice(step, step + STEPS).filter((v) => v !== null && v !== undefined);
      return [cell.key, known.length ? sumOf(known) / known.length : null];
    }));
    const best = bestOf(cells, means);
    if (![...best.values()].some(({ value }) => value >= WEAK_FROM)) continue;
    for (const [surface, { value }] of best) {
      if (value >= WEAK_FROM) quarters.set(surface, (quarters.get(surface) ?? 0) + 1);
    }
    for (const [key, value] of means) if (value !== null) seen.add(key);
    const time = day.start + (step + STEPS / 2) * STEP;
    const states = shadeOf(cells, means, shadeAround(shading, sunAt(time, latitude, longitude)));
    for (const cell of cells) {
      if (states.get(cell.key) !== 'weak') continue;
      const top = best.get(cell.surface.id);
      const before = weak.get(cell.key) ?? { count: 0, loss: 0 };
      const loss = top.value - means.get(cell.key);
      // Told is the moment at which most was missing.
      const worst = loss > before.loss ? { loss, time, own: means.get(cell.key), best: top } : before;
      weak.set(cell.key, { ...worst, count: before.count + 1 });
    }
  }
  return { quarters, weak, seen };
}

/** Every cell with a value today, whatever it is. */
const anyValue = (day, { power }) => (day?.series[power] ?? []).some((v) => v !== null && v !== undefined);

/**
 * { total, compared, good, reports, mute, looks }.
 *
 * `total` are the panels that have a neighbour to be compared with, `compared`
 * those with enough light for it today, `reports` all cells that have a value,
 * `mute` whether none has one although the sun is well up. `looks` are the
 * ones that need a look: { cell, now, time, own, best } for a weak one,
 * { cell, silent: 'now' | 'today' } for one without a value, and `fault` when
 * it has been weak for days.
 */
export function reviewOf({ cells, day, shading, values, blocked }, faults, place) {
  const { quarters, weak, seen } = dayOf(cells, day, shading, place);
  const live = values.up;
  // Inverters sleep in little light; then a value from earlier today will do.
  const awake = live && sunAt(values.time, place.latitude, place.longitude).elevation >= AWAKE;
  const has = (c) => (values.watts.get(c.key) ?? null) !== null;
  const best = bestOf(cells, values.watts);
  const now = live ? shadeOf(cells, values.watts, blocked) : new Map();
  const several = cells.filter((c) => c.surface.panels.length > 1);
  const brightNow = (id) => live && best.get(id).value >= WEAK_FROM;
  const bright = (id) => (quarters.get(id) ?? 0) >= ENOUGH || brightNow(id);
  const compared = new Set(several.filter((c) => bright(c.surface.id)));
  const looks = [];
  for (const cell of several) {
    const { id } = cell.surface;
    const fault = Boolean(faults.get(id)?.includes(cell.label));
    const past = weak.get(cell.key);
    if (brightNow(id) && !has(cell)) looks.push({ cell, silent: seen.has(cell.key) ? 'now' : 'today', fault });
    else if (bright(id) && !has(cell) && !seen.has(cell.key)) looks.push({ cell, silent: 'today', fault });
    else if (now.get(cell.key) === 'weak') {
      looks.push({ cell, now: true, time: values.time, own: values.watts.get(cell.key), best: best.get(id), fault });
    } else if (past?.count >= ENOUGH) {
      looks.push({ cell, now: false, time: past.time, own: past.own, best: past.best, fault });
    } else if (fault) looks.push({ cell, fault });
  }
  // A surface with one sensor has no neighbour to be compared with, but it can
  // be missed. When nobody reports, that is said once and not for each.
  if (awake && cells.some(has)) {
    for (const cell of cells) {
      if (cell.surface.panels.length <= 1 && !has(cell)) looks.push({ cell, silent: anyValue(day, cell) ? 'now' : 'today' });
    }
  }
  const reports = cells.filter((c) => has(c) || (!awake && anyValue(day, c))).length;
  return {
    total: several.length,
    compared: compared.size,
    good: compared.size - looks.filter((l) => compared.has(l.cell)).length,
    reports,
    mute: awake && !reports,
    looks,
  };
}

/**
 * Whether a short reference may stand beside a state: the switch is known to be
 * off, Home Assistant is in reach and has delivered the values of today, and
 * nothing is broken.
 */
export const mayQuip = (info, review, values, { settled, missing = false, offline = null }) =>
  info?.no_humour === false && !offline && Boolean(settled) && !missing && verdictOf(review, values).state !== 'problem';

/**
 * The verdict: { state, title, text }, the texts as keys of the text module.
 *
 * `state` is 'ok', 'notice' when something needs a look, and 'problem' when no
 * panel reports in full light. It is 'unknown' while nothing can be said, and
 * then nothing is: also when Home Assistant is out of reach, `offline` being
 * the time since when, or when it does not deliver the values of today.
 */
export function verdictOf({ total, compared, good, mute, looks }, { up, over }, { settled = true, missing = false, offline = null } = {}) {
  const say = (state, title, text) => ({ state, title: [title], text: [text] });
  if (offline) return { state: 'unknown', title: ['offlineTitle', { time: offline }], text: ['offlineText'] };
  if (!settled) return say('unknown', 'checking', 'checkingText');
  if (missing) return say('unknown', 'noAnswer', 'noAnswerText');
  if (mute) return say('problem', 'noValues', 'noValuesText');
  // A surface with one sensor is no panel.
  const [one, many] = looks.some((l) => l.cell.label) ? ['oneLooks', 'manyLook'] : ['oneSurfaceLooks', 'manySurfacesLook'];
  const text = looks.length ? [looks.length > 1 ? many : one, { count: looks.length }] : null;
  if (!compared) {
    const why = !total ? say('unknown', 'noSingles', 'noSinglesText')
      : over ? say('unknown', 'noVerdictToday', 'tooDarkToday')
      : say('unknown', 'noVerdictYet', up ? 'tooDarkYet' : 'beforeSunrise');
    return text ? { ...why, state: 'notice', text } : why;
  }
  const all = compared === total;
  const title = good < compared
    ? [all ? 'someWell' : 'someComparedWell', { good, count: compared }]
    : [all ? 'allWell' : 'allComparedWell', { count: compared }];
  if (text) return { state: 'notice', title, text };
  return { state: 'ok', title, text: all ? ['nobodyWeak'] : ['othersTooDark', { count: total - compared }] };
}
