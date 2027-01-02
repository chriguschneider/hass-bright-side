// The course of a day, hour by hour, and the days behind the hit rate of the
// forecast. Pure.

import { dimmed, filled, STEP_MINUTES } from './day.js';

const QUARTER = 900_000;
const HOUR = 3_600_000;
const PER_HOUR = 60 / STEP_MINUTES;
// Statistics are written a little late: only after this is a value missing.
const LATE = 600_000;
// A forecast that is off by less than this leans to no side.
const EVEN = 0.03;

const isKnown = (value) => value !== null && value !== undefined;

/** Energy in kWh of the sensors `ids` in the hour that begins at step `step`, null without any value. */
function measuredIn(series, step) {
  const within = (values) => values.slice(step, step + PER_HOUR).filter(isKnown);
  if (!series.some(({ raw }) => within(raw).length)) return null;
  const watts = series.reduce((sum, { whole }) => sum + within(whole).reduce((a, b) => a + b, 0), 0);
  return (watts * STEP_MINUTES) / 60 / 1000;
}

/** The same of a forecast { time: W } by quarters; null unless all four are there. */
function expectedIn(curve, time) {
  const quarters = [0, 1, 2, 3].map((i) => curve.get(time + i * QUARTER));
  return quarters.every(isKnown) ? quarters.reduce((a, b) => a + b, 0) / 4000 : null;
}

/**
 * The local day from `start` to `end`, hour by hour since its midnight, so 23
 * or 25 of them when the clocks change. Energies in kWh, null where unknown:
 * `measured` of the sensors `ids` in `day` (an hour that is not over holds what
 * there is), `latest` of `curve`, a Map of the forecast in W by quarters, and
 * `evening` of `evening`, the forecast of the evening before in Wh by hour.
 * `missing` is an hour that is over and light, without a measured value.
 * `place` is where the house stands: { latitude, longitude }.
 */
export function hoursOf({ start, end, day = null, ids = [], curve = new Map(), evening = null, now = Date.now(), place }) {
  const read = day?.start === start ? day : null;
  const series = ids.map((id) => read?.series[id] ?? []).map((raw) => ({ raw, whole: filled(raw) }));
  const dim = dimmed(place, curve);
  return Array.from({ length: Math.ceil((end - start) / HOUR) }, (_, i) => {
    const time = start + i * HOUR;
    const measured = read ? measuredIn(series, i * PER_HOUR) : null;
    const over = time + HOUR <= now - LATE;
    return {
      time,
      measured,
      latest: expectedIn(curve, time),
      evening: isKnown(evening?.[i]) ? evening[i] / 1000 : null,
      missing: Boolean(read) && measured === null && over && ![0, 1, 2, 3].some((q) => dim(time + q * QUARTER)),
    };
  });
}

/**
 * The hours of the days that are drawn, from the first to the last one with any
 * energy in one of them: [from, to), the same for all so that their bars line
 * up. [0, 0) without any.
 */
export function litHours(...days) {
  const lit = days.flatMap((hours) => hours.flatMap((h, i) => ([h.measured, h.latest, h.evening].some((v) => v > 0) ? [i] : [])));
  return lit.length ? [Math.min(...lit), Math.max(...lit) + 1] : [0, 0];
}

/** A day is far off when the forecast misses more than this share of what was measured. */
const FAR = 0.25;

/**
 * The days of the hit rate: { window, counted, close, far, throttled,
 * incomplete, error, bias, leans, days }. `far` missed by more than a quarter,
 * `close` did not. `leans` is 'high', 'low' or 'even', null without a day that
 * counted.
 */
export function hitsOf({ window, days, error, bias }) {
  const left = (why) => days.filter((d) => d.left_out === why).length;
  const counted = days.filter((d) => !d.left_out);
  // In hundredths of a kWh, as they are sent: exactly a quarter is still close.
  const cents = (value) => Math.round(value * 100);
  const paired = counted.filter((d) => isKnown(d.forecast) && isKnown(d.measured));
  const far = paired.filter((d) => Math.abs(cents(d.forecast) - cents(d.measured)) > FAR * cents(d.measured)).length;
  return {
    window,
    counted: counted.length,
    close: paired.length - far,
    far,
    throttled: left('curtailed'),
    incomplete: left('missing'),
    error,
    bias,
    leans: bias === null ? null : bias > EVEN ? 'high' : bias < -EVEN ? 'low' : 'even',
    days,
  };
}
