// The rest of today as Bright Side expects it: power per panel and direct sun
// per facade in quarters of an hour. Pure.

import { cellKey } from './picture.js';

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
