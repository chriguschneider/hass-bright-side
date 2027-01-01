// Day, week, month and year with paging: which days a period has, how far one
// can page, and the bar that chooses (shared design, "Statistics").
//
// Dates are local ones as 'YYYY-MM-DD'. They are counted in UTC, where every day
// is 24 hours long: neither the zone of the browser nor a change of the clocks
// moves them.

import { button, choice } from './page-parts.js';
import { html } from './picture.js';

const DAY = 86_400_000;

export const KINDS = ['day', 'week', 'month', 'year'];

const timeOf = (date) => Date.parse(`${date}T00:00:00Z`);
const dateOf = (time) => new Date(time).toISOString().slice(0, 10);
const addDays = (date, n) => dateOf(timeOf(date) + n * DAY);
const partsOf = (date) => date.split('-').map(Number);
// Month 0 is January; months and days outside their range carry over.
const dayOf = (year, month, day) => dateOf(Date.UTC(year, month, day));

function range(start, end) {
  const days = [];
  for (let time = timeOf(start); time <= timeOf(end); time += DAY) days.push(dateOf(time));
  return days;
}

/**
 * The days of a month. It opens with the last 30 days, as on the first of a
 * month it would be empty; paging back shows whole months.
 */
export function monthOf(offset, today) {
  if (offset === 0) return range(addDays(today, -29), today);
  const [year, month] = partsOf(today);
  return range(dayOf(year, month - 1 + offset, 1), dayOf(year, month + offset, 0));
}

/**
 * The days of a year. It opens with the last 12 months, that is this month so
 * far and the eleven before; paging back shows whole years.
 */
export function yearOf(offset, today) {
  const [year, month] = partsOf(today);
  if (offset === 0) return range(dayOf(year, month - 12, 1), today);
  return range(dayOf(year + offset, 0, 1), dayOf(year + offset, 11, 31));
}

const dayAlone = (offset, today) => [addDays(today, offset)];

function weekOf(offset, today) {
  const sinceMonday = (new Date(timeOf(today)).getUTCDay() + 6) % 7;
  const monday = addDays(today, 7 * offset - sinceMonday);
  return range(monday, addDays(monday, 6));
}

const RULES = { day: dayAlone, week: weekOf, month: monthOf, year: yearOf };

const spanOf = (days) => ({ start: days[0], end: days[days.length - 1], days });

/**
 * { kind, offset, start, end, days, back, next }. `offset` 0 is the present
 * period, -1 the one before. `first` is the oldest date there is something of,
 * null when there is nothing yet. With `ahead` there is a forecast, and Day goes
 * on to tomorrow. An offset beyond the end is taken back to it. `rules` replaces
 * how the days of a kind are found.
 */
export function periodOf(kind, offset, today, { first = null, ahead = false, rules } = {}) {
  const rule = { ...RULES, ...rules }[kind];
  const last = kind === 'day' && ahead ? 1 : 0;
  const at = Math.min(offset, last);
  return {
    kind,
    offset: at,
    ...spanOf(rule(at, today)),
    // Whether the one before reaches back to where there is something.
    back: first !== null && spanOf(rule(at - 1, today)).end >= first,
    next: at < last,
  };
}

/** The same date a year earlier; the end of a month stays the end of it. */
function yearBefore(date) {
  const [year, month, day] = partsOf(date);
  const end = dayOf(year - 1, month, 0);
  const isEnd = partsOf(addDays(date, 1))[2] === 1;
  return isEnd || day > partsOf(end)[2] ? end : dayOf(year - 1, month - 1, day);
}

/**
 * { kind, start, end, days } of the time to compare a period with: for a year
 * and the last 12 months the same dates a year earlier, for a whole month the
 * month before it, else as many days as the period has, right before it.
 */
export function before({ kind, offset, start, end, days }, { rules } = {}) {
  let earlier;
  if (kind === 'year') earlier = range(yearBefore(start), yearBefore(end));
  // Seen from its first day, the month before is the last whole one.
  else if (kind === 'month' && offset < 0) earlier = { ...RULES, ...rules }.month(-1, start);
  else earlier = range(addDays(start, -days.length), addDays(start, -1));
  return { kind, ...spanOf(earlier) };
}

export const PERIOD_STYLE = `
  .period { display: flex; flex-wrap: wrap; align-items: center; gap: 8px 12px; }
  .pager { display: flex; align-items: center; gap: 4px; margin-inline-start: auto; }
  .pager strong { min-width: 120px; text-align: center; font-variant-numeric: tabular-nums; }
  /* One line, also on the page, where .round is a grid; no gap beside the empty text. */
  .pager .button { display: flex; gap: 0; }
  :host(.small) .pager { flex: 1 1 100%; justify-content: space-between; margin: 0; }
  :host(.small) .pager strong { min-width: 0; }
`;

/**
 * The bar on top: Day, Week, Month, Year, and the name of the period between two
 * arrows. `texts`: { label, day, week, month, year, earlier, later }. `choose`
 * takes a kind, `step` takes -1 or 1. `show` of what is returned takes what
 * `periodOf` returns and the name of it.
 */
export function periodBar({ texts, choose, step }) {
  const kinds = choice({ label: texts.label, options: KINDS.map((kind) => [kind, texts[kind]]), run: choose });
  // A disabled arrow is only marked so: it keeps the focus of who paged to the end with it.
  const arrow = (symbol, label, by) => button({
    text: '',
    label,
    symbol,
    className: 'round',
    run: (element) => {
      if (element.getAttribute('aria-disabled') !== 'true') step(by);
    },
  });
  const back = arrow('back', texts.earlier, -1);
  const next = arrow('more', texts.later, 1);
  const name = html('strong', { attributes: { role: 'status' } });
  const root = html('div', { className: 'period' }, kinds.root, html('div', { className: 'pager' }, back, name, next));
  const show = (period, text) => {
    kinds.show(period.kind);
    name.textContent = text;
    back.setAttribute('aria-disabled', String(!period.back));
    next.setAttribute('aria-disabled', String(!period.next));
  };
  return { root, show };
}
