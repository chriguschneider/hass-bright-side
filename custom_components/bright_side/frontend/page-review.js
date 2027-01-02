// What the first tab says about the panels: which ones need somebody, as the
// integration decided over several days, and the sentence about it. Pure.

import { sunAt } from './day.js';
import { cellKey } from './picture.js';

// Degrees above the horizon from which every panel should have a value.
const AWAKE = 10;

/** Every cell with a value today, whatever it is. */
const anyValue = (day, { power }) => (day?.series[power] ?? []).some((v) => v !== null && v !== undefined);

/** Whether the map of the shade has been read and holds nothing yet. */
const unlearned = (shading) => Boolean(shading) && shading.panels.every((p) => !Object.keys(p.blocked).length);

/**
 * { total, compared, good, reports, mute, looks }, from `info`, the answer of
 * `bright_side/page`.
 *
 * `total` are the panels that have a neighbour to be compared with, `compared`
 * those with a verdict, which an integration without `needs` has for none.
 * `looks` are the ones that need somebody: { cell, kind: 'nothing', days } or
 * { cell, kind: 'weak', loss }. `reports` are all cells that have a value,
 * `mute` whether none has one although the sun is well up.
 */
export function reviewOf({ cells, day, values }, info, { latitude, longitude }) {
  // Inverters sleep in little light; then a value from earlier today will do.
  const awake = values.up && sunAt(values.time, latitude, longitude).elevation >= AWAKE;
  const reports = cells.filter((c) => (values.watts.get(c.key) ?? null) !== null || (!awake && anyValue(day, c))).length;
  const known = new Map(cells.map((c) => [c.key, c]));
  const looks = (info?.needs ?? []).flatMap(({ surface, panel, kind, days, loss }) => {
    const cell = known.get(cellKey(surface, panel));
    return cell ? [{ cell, kind, days, loss }] : [];
  });
  const total = info?.total ?? cells.filter((c) => c.surface.panels.length > 1).length;
  const compared = info?.needs ? info.compared : 0;
  return { total, compared, good: Math.max(0, compared - looks.length), reports, mute: awake && !reports, looks };
}

/**
 * Whether a short reference may stand on the page: the switch is known to be
 * off, Home Assistant is in reach and has delivered the values of today, and
 * nothing is broken.
 */
export const mayQuip = (info, { mute }, { settled, missing = false, offline = null }) =>
  info?.no_humour === false && !offline && Boolean(settled) && !missing && !mute;

/**
 * The status, the first of these that applies: { state, title, text, quip }, or
 * null when there is nothing to say. `title` and each entry of `text` are a key
 * of the text module with its values; `quip` is the key of the short reference
 * that may take the place of the title.
 *
 * `offline` is the time since when Home Assistant is out of reach, `missing`
 * says that it does not deliver the values of today, and `info` that the answer
 * about the panels has come, which `failed` says it did not. `power` is what
 * `powerStatus` says about the energy, or null.
 */
export function verdictOf({ total, compared, good, mute, looks }, { over }, {
  info, failed = null, shading = null, settled = true, missing = false, offline = null, power = null,
} = {}) {
  const say = (state, title, text = [], quip = null) => ({ state, title: [title].flat(), text: text.map((t) => [t].flat()), quip });
  if (offline) return say('unknown', ['offlineTitle', { time: offline }], ['offlineText']);
  if (!settled || (!info && !failed)) return say('unknown', 'checking', ['checkingText']);
  if (missing) return say('unknown', 'noAnswer', ['noAnswerText']);
  if (mute) return say('problem', 'noValues', ['noValuesText']);
  if (looks.length) {
    const some = [looks.length > 1 ? 'manyLook' : 'oneLooks', { count: looks.length }];
    // "0 of 8 run well" would condemn panels that nobody could judge.
    if (!good && looks.length < total) return say('notice', some);
    return say('notice', ['someWell', { good, count: total }], [some]);
  }
  // What the energy says comes next: it is about this moment.
  if (power) return say(power.state, power.title, power.text, power.quip);
  const unjudged = total > 0 && !compared;
  const why = info ? 'threeDays' : 'notChecked';
  const all = total > 0 && compared === total;
  const verdict = !total ? null
    : unjudged ? say('unknown', 'noVerdictYet', [why])
    : all ? say('ok', ['allWell', { count: total }], ['nobodyWeak'], 'quipAll')
    : say('ok', ['allComparedWell', { count: compared }], [['notJudged', { count: total - compared }]]);
  if (over) {
    const beside = !verdict ? [] : [verdict.title, ...(unjudged ? verdict.text : [])];
    return say(compared ? 'ok' : 'unknown', 'sunHasSet', beside, 'quipSunSet');
  }
  if (!unjudged && unlearned(shading)) return say('unknown', 'noShadeYet', ['shadeTakes'], 'quipShade');
  return verdict;
}
