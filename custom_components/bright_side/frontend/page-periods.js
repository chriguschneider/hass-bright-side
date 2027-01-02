// The energy of the panels in the periods of Yield: a past day from the hourly
// statistics of Home Assistant, longer periods from the stored days
// (ADR-0014). Pure, except for the one question to the recorder.

import { midnight, STEP_MINUTES } from './day.js';
import { dateIn } from './page-day.js';

const DAY = 86_400_000;
const STEP = STEP_MINUTES * 60_000;
const PER_HOUR = 60 / STEP_MINUTES;

const isKnown = (value) => value !== null && value !== undefined;

/** Start and end of the local day `date`, as 2026-06-21. */
export function dayRange(date, zone) {
  const noon = Date.parse(`${date}T12:00:00Z`);
  let from = midnight(new Date(noon), zone);
  // Far from Greenwich noon of UTC is already, or still, another day.
  const found = dateIn(from, zone);
  if (found !== date) from = midnight(new Date(noon + (found < date ? DAY : -DAY)), zone);
  return { from, to: midnight(new Date(from + 1.5 * DAY), zone) };
}

/**
 * One past day from the hourly means of the recorder: { start, steps, series,
 * energy }. `series` is that of a day as the card reads it, in steps of five
 * minutes; `energy` is kWh per sensor, null without any value.
 */
export function dayOfRows(rows, ids, { from, to }) {
  const steps = Math.round((to - from) / STEP);
  const series = {};
  const energy = new Map(ids.map((id) => {
    const values = new Array(steps).fill(null);
    let sum = null;
    for (const { start, mean } of rows[id] ?? []) {
      const step = Math.round((new Date(start).getTime() - from) / STEP);
      if (!Number.isFinite(mean) || step < 0 || step >= steps) continue;
      values.fill(mean, step, Math.min(steps, step + PER_HOUR));
      sum = (sum ?? 0) + Math.max(0, mean) / 1000;
    }
    series[id] = values;
    return [id, sum];
  }));
  return { start: from, steps, series, energy };
}

const known = new Map();

/** A day that is over does not change, so it is read from the recorder once. */
export function loadDayOf(hass, ids, date) {
  const span = dayRange(date, hass.config?.time_zone);
  const key = JSON.stringify([span, ids]);
  if (!known.has(key)) {
    const answer = hass.callWS({
      type: 'recorder/statistics_during_period',
      start_time: new Date(span.from).toISOString(),
      end_time: new Date(span.to).toISOString(),
      statistic_ids: ids,
      period: 'hour',
      types: ['mean'],
      units: { power: 'W' },
    }).then((rows) => dayOfRows(rows, ids, span));
    // An empty answer may come before the recorder has made the statistics.
    answer.then((day) => [...day.energy.values()].some(isKnown) || known.delete(key), () => known.delete(key));
    known.set(key, answer);
  }
  return known.get(key);
}

/** kWh of the plant by date from an answer of `bright_side/history`; no entry without a value. */
export const measuredOf = (answer) =>
  new Map((answer?.days ?? []).filter((d) => isKnown(d.measured)).map((d) => [d.day, d.measured / 1000]));

/**
 * { sum, days, mean } of those of `dates` that have a value in `values`: a day
 * without one counts for nothing, and with none `sum` and `mean` are null.
 */
export function totalOf(dates, values) {
  const found = dates.map((date) => values.get(date)).filter(isKnown);
  const sum = found.length ? found.reduce((a, b) => a + b, 0) : null;
  return { sum, days: found.length, mean: sum === null ? null : sum / found.length };
}

/**
 * The months of `dates`: { month, dates, sum, days, mean }. The mean is that of
 * a full day: `today` is in the sum, but not in the mean, as it is not over.
 */
export function monthsOf(dates, values, today) {
  const months = new Map();
  for (const date of dates) {
    const month = date.slice(0, 7);
    if (!months.has(month)) months.set(month, []);
    months.get(month).push(date);
  }
  return [...months].map(([month, of]) => {
    const full = totalOf(of.filter((date) => date < today), values);
    return { month, dates: of, sum: totalOf(of, values).sum, days: full.days, mean: full.mean };
  });
}

/**
 * kWh and number of days of every cell in a stored period: { kwh, days }, both
 * by the key of the cell. `now` is what today brought so far, by the same key;
 * it is not stored yet.
 */
export function panelsOf(answer, cells, now = new Map()) {
  const stored = new Map((answer?.panels ?? []).map((p) => [JSON.stringify([p.surface, p.panel]), p]));
  const kwh = new Map();
  const days = new Map();
  for (const { key, surface, label } of cells) {
    const past = stored.get(JSON.stringify([surface.id, label]));
    const today = now.get(key);
    kwh.set(key, past || isKnown(today) ? (past?.wh ?? 0) / 1000 + (today ?? 0) : null);
    days.set(key, (past?.days ?? 0) + (isKnown(today) ? 1 : 0));
  }
  return { kwh, days };
}

// kWh of the best panel from which a share says something: at dawn a single
// watt more would be worth 30 %.
const COMPARABLE = 0.05;

/**
 * Rows of the panels by surface: [{ surface, total, rows: [{ cell, kwh,
 * share }] }]. `share` is that of the best panel of the surface, null where
 * there is nothing to compare, or too little of it.
 */
export function tableOf(cells, kwh) {
  const groups = new Map();
  for (const cell of cells) {
    if (!groups.has(cell.surface.id)) groups.set(cell.surface.id, { surface: cell.surface, total: null, rows: [] });
    const group = groups.get(cell.surface.id);
    const value = kwh.get(cell.key) ?? null;
    if (value !== null) group.total = (group.total ?? 0) + value;
    group.rows.push({ cell, kwh: value });
  }
  for (const { rows } of groups.values()) {
    const best = Math.max(...rows.map((r) => r.kwh ?? 0));
    for (const row of rows) row.share = row.kwh === null || best < COMPARABLE || rows.length < 2 ? null : row.kwh / best;
    rows.sort((a, b) => String(a.cell.label).localeCompare(String(b.cell.label), 'en', { numeric: true }));
  }
  return [...groups.values()];
}
