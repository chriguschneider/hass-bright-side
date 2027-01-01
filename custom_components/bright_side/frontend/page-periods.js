// The energy of every panel over past days, from the hourly statistics of
// Home Assistant. Pure, except for the one question to the recorder.

import { midnight } from './day.js';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

/** Whole days before today that a period covers. */
export const PERIODS = { today: 0, yesterday: 1, week: 7, month: 30 };

/** Start and end of the `days` local days before the one `now` is in. */
export function spanOf(now, days, zone) {
  const to = midnight(new Date(now), zone);
  // Half a day off midnight, so that no change of the clocks matters.
  return { from: midnight(new Date(to - days * DAY + DAY / 2), zone), to };
}

/**
 * { from, to, days, energy }: kWh per sensor, null without any value, and the
 * number of days on which one of them delivered something.
 */
export function energiesOf(rows, ids, { from, to }) {
  const lit = new Set();
  const energy = new Map(ids.map((id) => {
    const known = (rows[id] ?? []).filter((r) => Number.isFinite(r.mean));
    let sum = 0;
    for (const { start, mean } of known) {
      if (mean <= 0) continue;
      sum += mean / 1000;
      lit.add(Math.floor((new Date(start).getTime() - from) / DAY));
    }
    return [id, known.length ? sum : null];
  }));
  return { from, to, days: lit.size, energy };
}

// kWh of the best panel from which a share says something: at dawn a single
// watt more would be worth 30 %.
const COMPARABLE = 0.05;

const known = new Map();

/** The days before today do not change, so each period is read once a day. */
export function loadPeriod(hass, ids, days, now = Date.now()) {
  const span = spanOf(now, days, hass.config?.time_zone);
  const key = JSON.stringify([days, span.to, ids]);
  if (!known.has(key)) {
    const answer = hass.callWS({
      type: 'recorder/statistics_during_period',
      start_time: new Date(span.from).toISOString(),
      end_time: new Date(span.to).toISOString(),
      statistic_ids: ids,
      period: 'hour',
      types: ['mean'],
      units: { power: 'W' },
    }).then((rows) => energiesOf(rows, ids, span));
    answer.catch(() => known.delete(key));
    known.set(key, answer);
  }
  return known.get(key);
}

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
