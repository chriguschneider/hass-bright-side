// The course of a day, measured next to expected, and the days behind the
// hit rate of the forecast. Pure.

import { slotOf } from './chart.js';
import { barsOf, dimmed } from './day.js';

const QUARTER = 900_000;
const HOUR = 3_600_000;
// A forecast that is off by less than this leans to no side.
const EVEN = 0.03;

/**
 * Quarters of an hour from the first to the last light, from full hour to full
 * hour, as the chart takes them. Empty without any light. `place` is where the
 * house stands: { latitude, longitude }.
 */
export function courseOf(curve, { day = null, ids = [], now = Date.now(), place } = {}) {
  const bars = day ? barsOf(day, ids, day.start, day.start + day.steps * 300_000) : [];
  const measured = new Map(bars.filter((b) => !b.ahead).map((b) => [b.time, b.value]));
  const lit = [...curve, ...measured].filter(([, w]) => w > 0).map(([time]) => time);
  if (!lit.length) return [];
  const from = Math.floor(Math.min(...lit) / HOUR) * HOUR;
  const to = Math.ceil((Math.max(...lit) + QUARTER) / HOUR) * HOUR;
  const dim = dimmed(place, curve);
  return Array.from({ length: Math.round((to - from) / QUARTER) }, (_, i) => {
    const time = from + i * QUARTER;
    return slotOf({ time, measured: measured.get(time), forecast: curve.get(time), dim: dim(time) }, now, curve.size > 0);
  });
}

/**
 * The days of the hit rate: { window, counted, throttled, incomplete, error,
 * bias, leans, days }. `leans` is 'high', 'low' or 'even', null without a day
 * that counted.
 */
export function hitsOf({ window, days, error, bias }) {
  const left = (why) => days.filter((d) => d.left_out === why).length;
  return {
    window,
    counted: days.filter((d) => !d.left_out).length,
    throttled: left('curtailed'),
    incomplete: left('missing'),
    error,
    bias,
    leans: bias === null ? null : bias > EVEN ? 'high' : bias < -EVEN ? 'low' : 'even',
    days,
  };
}
