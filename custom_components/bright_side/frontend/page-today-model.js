// What the first tab says about the energy, worked out from the answer of
// `bright_side/energy` about today (ADR-0015). Pure. Power is in W, energy in
// Wh; a value that is not known is null, and never 0.

import { hasEnergy, isKnown } from './page-energy-model.js';
import { dayRange } from './page-periods.js';

const HOUR = 3_600_000;
// Less than this in W is nothing that flows.
const SMALL = 20;
// The charge, in percent above the reserve, up to which a battery is empty.
const EMPTY = 0.5;
// Nobody calls a battery empty with more than this in percent: there a high reserve is kept.
const LOW = 20;
// What is worth saying will be left over, and what an hour of it begins with, in Wh.
const WORTH = 2000;
const HOUR_BEGINS = 100;

/** Whether none of `parts` is silent or late. */
const trusted = ({ missing, late }, parts) => !parts.some((part) => missing.includes(part) || late.includes(part));

const above = (value) => isKnown(value) && value > SMALL;

/** The sun gives all the house uses. */
const covers = ({ now }) => above(now.sun) && above(now.house) && isKnown(now.from_sun) && now.house - now.from_sun <= SMALL;

/**
 * What the energy says about this moment, as the status of the page: { state,
 * title, text, quip } with keys of the text module, or null.
 */
export function powerStatus(answer) {
  if (!answer || !hasEnergy(answer.set)) return null;
  const { set, now } = answer;
  if (covers(answer) && trusted(answer, ['sun', 'house', 'grid', 'battery'])) {
    return { state: 'ok', title: 'sunCovers', text: set.battery && above(now.charged) ? ['andCharging'] : [], quip: 'quipGrid' };
  }
  const done = set.percent && isKnown(now.percent) && now.percent <= (now.reserve ?? 0) + EMPTY && !above(now.discharged);
  if (!done || !trusted(answer, ['percent', 'reserve', 'battery'])) return null;
  const onGrid = above(now.from_grid) && trusted(answer, ['grid', 'house']);
  const text = onGrid ? ['onGrid'] : [];
  return now.percent > LOW
    ? { state: 'ok', title: 'batteryKeeps', text, quip: 'quipResting' }
    : { state: 'notice', title: 'batteryEmpty', text, quip: 'quipDead' };
}

/**
 * The box "Now". `mode` is 'sun' while what the sun gives is the news, and
 * 'house' when it gives too little and the news is where the power of the house
 * comes from. `head` is the big number in W. `rows`: [{ part, key, value,
 * tone }], `key` naming the row and `value` undefined without a sensor for it; `split` are the shares of the bar, null while
 * one of them is not known.
 */
export function nowOf(answer, time = Date.now()) {
  const { set, now, expected } = answer;
  const battery = set.battery || set.percent;
  const sunny = covers(answer);
  const mode = sunny || !set.house ? 'sun' : 'house';
  const hour = expected?.hours.find((h) => {
    const start = Date.parse(h.start);
    return start <= time && time < start + HOUR;
  });
  const usual = hour?.house ?? null;

  // A battery takes in or gives out, and the grid likewise.
  const charging = isKnown(now.charged) && now.charged > (now.discharged ?? 0);
  const discharging = isKnown(now.discharged) && now.discharged > (now.charged ?? 0);
  // With nothing either way it is the direction that goes with the news.
  const exporting = mode === 'sun'
    ? !(isKnown(now.imported) && now.imported > (now.exported ?? 0))
    : isKnown(now.exported) && now.exported > (now.imported ?? 0);
  const rows = [];
  const row = (part, key, value, tone) => rows.push({ part, key, value, tone });

  if (mode === 'sun') {
    if (set.house) row('house', 'rowHouse', now.house, 'sun');
    if (battery) {
      const key = discharging ? 'rowFromBattery' : 'rowBattery';
      // Without a sensor for its power there is no value at all.
      row('battery', key, set.battery ? (discharging ? now.discharged : now.charged) : undefined, 'battery');
    }
    if (set.grid) row('grid', exporting ? 'rowToGrid' : 'rowFromGrid', exporting ? now.exported : now.imported, 'grid');
  } else {
    // At night the sun is no source, and nobody asks for its 0.
    if (now.from_sun !== 0) row('sun', 'rowSun', now.from_sun, 'sun');
    if (battery) {
      const key = charging ? 'rowIntoBattery' : discharging ? 'rowFromBattery' : 'rowBattery';
      row('battery', key, set.battery ? (charging ? now.charged : now.from_battery) : undefined, 'battery');
    }
    if (set.grid) row('grid', exporting ? 'rowToGrid' : 'rowFromGrid', exporting ? now.exported : now.from_grid, 'grid');
  }

  const head = mode === 'sun' ? now.sun : now.house;
  // The bar divides the head: what the sun gives, or what the house uses.
  const shares = mode === 'sun'
    ? [set.house ? [now.from_sun, 'sun'] : null, set.battery ? [now.charged, 'battery'] : null, set.grid ? [now.exported, 'grid'] : null]
    : [[now.from_sun, 'sun'], set.battery ? [now.from_battery, 'battery'] : null, set.grid ? [now.from_grid, 'grid'] : null];
  const parts = shares.filter(Boolean);
  const sum = parts.reduce((a, [value]) => a + (value ?? 0), 0);
  const total = Math.max(head ?? 0, sum);
  const split = set.house && isKnown(head) && total > SMALL && parts.every(([value]) => isKnown(value))
    ? parts.filter(([value]) => value > 0).map(([value, tone]) => ({ tone, share: value / total })) : null;

  return { mode, head: head ?? null, usual, rows, split, charging, discharging, exporting };
}

/**
 * The power that will be left over tomorrow, when it is worth saying and
 * nothing stands against it: { wh, from, sold, used, variable } or null. The
 * forecast and what the house usually uses are known, and no sensor the outlook
 * rests on is silent. `sold` and `used` are what it brings, null without a
 * price; `variable` says that a price comes from a sensor.
 */
export function leftOverOf(answer, { today, zone }) {
  const { set, now, expected } = answer;
  const wh = expected?.left_over?.tomorrow;
  if (!set.house || !isKnown(wh) || wh < WORTH) return null;
  const usual = expected.usual?.tomorrow;
  if (!usual || !(usual.weekdays || usual.recent)) return null;
  const rests = [
    'house',
    ...(set.house === 'calculated' ? ['grid', 'battery'] : []),
    ...(set.battery ? ['percent', 'capacity', 'reserve'] : []),
  ];
  if (!trusted(answer, rests)) return null;
  const tomorrow = dayRange(today, zone).to;
  const first = expected.hours.find((h) => Date.parse(h.start) >= tomorrow && h.exported >= HOUR_BEGINS);
  if (!first) return null;
  const brings = (price, part) => (set[part] && isKnown(now[part]) && price > 0 && trusted(answer, [part]) ? (wh / 1000) * price : null);
  return {
    wh, from: Date.parse(first.start), sold: brings(now.sell, 'sell'), used: brings(now.buy, 'buy'),
    variable: set.buy === 'sensor' || set.sell === 'sensor',
  };
}
