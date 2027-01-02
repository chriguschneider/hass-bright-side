// The rest of today as Bright Side expects it: power per panel and direct sun
// per facade in quarters of an hour. Pure.

import { cellKey } from './picture.js';
import { sumOf } from './values.js';

/**
 * The answer of `bright_side/forecast` as { start, end, length, complete, watts,
 * direct }, or null without a forecast. Only the quarters without a gap from the
 * first one on count: beyond a gap the energy until then would be wrong.
 * `complete` is whether they reach to the end of the day; the integration
 * decides it, as for the sensor of the rest of today.
 */
export function outlookOf(answer) {
  const times = (answer?.times ?? []).map((t) => Date.parse(t));
  if (!times.length) return null;
  const length = answer.minutes * 60_000;
  let count = 1;
  while (count < times.length && times[count] - times[count - 1] === length) count++;
  return {
    start: times[0],
    end: times[0] + count * length,
    length,
    complete: answer.complete === true && count === times.length,
    watts: new Map(answer.panels.map((p) => [cellKey(p.surface, p.panel), p.watts.slice(0, count)])),
    direct: new Map(answer.facades.map((f) => [f.id, f.direct.slice(0, count)])),
  };
}

/** A value at a time, between the middles of the quarters. */
export function expectedAt({ start, length }, values, time) {
  if (!values?.length) return null;
  const place = Math.min(Math.max((time - start) / length - 0.5, 0), values.length - 1);
  const low = Math.floor(place);
  return values[low] + ((values[low + 1] ?? values[low]) - values[low]) * (place - low);
}

/** The values as `barsOf` takes a forecast: { ISO time: value }. */
export function barsAhead(outlook, values) {
  return Object.fromEntries((values ?? []).map((value, i) => [new Date(outlook.start + i * outlook.length).toISOString(), value]));
}

/** Energy in kWh between two times. */
export function energyBetween({ start, length }, values, from, to) {
  return (values ?? []).reduce((sum, watts, i) => {
    const begin = start + i * length;
    const part = Math.min(to, begin + length) - Math.max(from, begin);
    return part > 0 ? sum + (watts * part) / 3_600_000_000 : sum;
  }, 0);
}

/**
 * Every surface at a time of today: ID -> { energy, share }.
 *
 * `energy` is what its panels delivered until `at` in kWh, for a time after `now`
 * with what is expected until then, and null when nobody knows. `share` is the
 * part of the whole day, which is what was delivered plus what the outlook
 * expects for the rest. Without a forecast for all of it there is no whole, and
 * the share is null.
 *
 * `today` and `then` are the energies of the cells until now and until `at`.
 * `asleep` is whether the sun was not up long enough to expect anything yet,
 * `over` whether it has set, `planned` whether a source of forecasts is chosen.
 */
export function surfacesAt(cells, { today, then = today, outlook, now, at = now, over = false, asleep = false, planned = false }) {
  const surfaces = new Map();
  for (const { surface } of cells) surfaces.set(surface.id, cells.filter((c) => c.surface.id === surface.id));
  return new Map([...surfaces].map(([id, own]) => {
    const sum = (values) => sumOf(own.map((c) => values.get(c.key)));
    const delivered = sum(today) ?? (asleep ? 0 : null);
    const foreseen = Boolean(outlook) && own.every((c) => outlook.watts.has(c.key));
    const expected = (from, to) => sumOf(own.map((c) => energyBetween(outlook, outlook.watts.get(c.key), from, to)));
    const ahead = at > now;
    const energy = !ahead ? sum(then) : foreseen && delivered !== null ? delivered + expected(now, at) : null;
    const rest = over ? (planned ? 0 : null) : foreseen && outlook.complete ? expected(now, outlook.end) : null;
    if (delivered === null || rest === null) return [id, { energy, share: null }];
    const whole = delivered + rest;
    return [id, { energy, share: whole > 0 ? Math.min(1, (energy ?? 0) / whole) : over ? 1 : 0 }];
  }));
}
