// The chart of a day as the page draws it, on the first tab and in the view
// Forecast of Solar: a bar per hour for what was measured, a pale one beside it
// for the forecast of the evening before, and the latest forecast as a dashed
// line. Today and tomorrow share their hours and their scale. Tomorrow has no
// pale bars: its evening before is not over.

import { curveOf, midnight, numberOf } from './day.js';
import { clockIn } from './format.js';
import { bars, topOfScale } from './page-bars.js';
import { hoursOf, litHours } from './page-course.js';
import { box, failure, keep, rows, shapes } from './page-parts.js';
import { html } from './picture.js';

const HOUR = 3_600_000;

/**
 * Whether a source for the forecast is chosen. Without an answer yet, the
 * entities tell; they stay in the registry when somebody chooses none.
 */
export const isChosen = ({ info, insight }) =>
  Boolean(info?.forecast === undefined ? insight.plant.forecast.today : info.forecast);

/** The date of a moment where the house stands, as 2026-06-21. */
export const dateIn = (time, timeZone) =>
  new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(time);

/**
 * What was forecast the evening before for the day `day`, in Wh by hour; null
 * without a curve. An integration that does not know the question answers with
 * an error.
 */
export async function loadEvening(hass, plantId, day) {
  const answer = await hass.callWS({
    type: 'bright_side/history', start: day, end: day, ...(plantId ? { entry_id: plantId } : {}),
  });
  return answer?.hours?.forecast ?? null;
}

/** "about 12.3 kWh" for a whole day, or nothing. */
export function sumOf({ insight, hass, words, number }, name) {
  const id = insight.plant.forecast[name];
  const value = id ? numberOf(hass.states[id]) : null;
  return value === null ? undefined : words('about', { value: `${number(value, 1)}\u00a0kWh` });
}

/** Both days by the hour. Without a forecast source only what was measured. */
function daysOf(page, now) {
  const { hass, insight, evening } = page;
  const zone = hass.config?.time_zone;
  const chosen = isChosen(page);
  const today = midnight(new Date(now), zone);
  const tomorrow = midnight(new Date(today + 36 * HOUR), zone);
  const after = midnight(new Date(tomorrow + 36 * HOUR), zone);
  const curve = (name) => (chosen ? curveOf(hass.states[insight.plant.forecast[name]]?.attributes?.watts) : new Map());
  return {
    chosen,
    today: hoursOf({
      start: today, end: tomorrow, day: insight.day, ids: insight.cells.map((c) => c.power).filter(Boolean), curve: curve('today'),
      evening: chosen && evening?.day === dateIn(today, zone) ? evening.hours : null, now, place: hass.config,
    }),
    tomorrow: chosen ? hoursOf({ start: tomorrow, end: after, curve: curve('tomorrow'), now, place: hass.config }) : [],
  };
}

/** What `bars` draws for today or tomorrow, and what a picked hour says: `entries` is empty without any value. */
export function dayModel(page, name, now = Date.now()) {
  const { hass, words, clock, number } = page;
  const days = daysOf(page, now);
  const [from, to] = litHours(days.today, days.tomorrow);
  const today = name === 'today';
  const all = [...days.today, ...days.tomorrow];
  const hours = (today ? days.today : days.tomorrow).slice(from, to);
  const settled = page.insight.settled;
  const kwh = (value) => `${number(value, 1)}\u00a0kWh`;

  const entries = hours.map((h) => ({
    label: clockIn(hass, h.time, true), name: clock(h.time),
    full: today ? h.measured : null, pale: today ? h.evening : null, missing: today && settled && h.missing,
  }));
  const says = hours.map((h, i) => {
    const { full, pale } = entries[i];
    const value = full ?? h.latest ?? pale;
    const running = h.time <= now && now < h.time + HOUR;
    const kind = full !== null ? words(running ? 'measuredSoFar' : 'measured')
      : value !== null ? words('expected') : entries[i].missing ? words('noData') : null;
    const told = [
      entries[i].name, kind,
      today && pale !== null && value !== null ? `${words('eveningForecast')} ${kwh(pale)}` : null,
      full !== null && h.latest !== null ? `${words('latestForecast')} ${kwh(h.latest)}` : null,
    ];
    return { time: h.time, value: value === null ? '–' : kwh(value), text: told.filter(Boolean).join(' · ') };
  });
  const place = hours.length ? (now - hours[0].time) / HOUR : 0;

  return {
    entries, says,
    series: {
      // Also where tomorrow has none, so that both days explain the same.
      full: { name: words('measured'), keep: days.today.some((h) => h.measured > 0) },
      pale: { name: words('eveningForecast') },
    },
    line: days.chosen ? { values: hours.map((h) => h.latest), name: words('latestForecast'), tone: 'moon' } : null,
    beside: days.chosen,
    top: topOfScale(all.flatMap((h) => [h.measured, h.latest, h.evening])),
    // In steps of five minutes, so that the chart is not drawn anew all the time.
    now: today && place > 0 && place < hours.length ? Math.round(place * 12) / 12 : null,
    unit: 'kWh',
    label: `${words(name)}: ${words('courseLabel')}`,
  };
}

/** The number of a day and the sentence below it; null with nothing to say. */
function statOf(page, name) {
  const { insight, words, number } = page;
  const sum = sumOf(page, name);
  if (name !== 'today') return sum ? { value: sum, text: words('wholeDay') } : null;
  const { delivered, over } = insight.values;
  const measured = delivered === null || delivered === undefined ? null : `${number(delivered, 1)}\u00a0kWh`;
  if (sum) {
    const text = measured === null ? (insight.settled ? '' : words('loading'))
      : words(over ? 'measuredAll' : 'soFar', { value: number(delivered, 1) });
    return { value: sum, text };
  }
  return measured === null ? null : { value: measured, text: words(over ? 'measured' : 'soFarOnly') };
}

/**
 * The number of a day and its chart. A picked hour puts its value where the
 * number of the day is.
 */
export class DayChart {
  // The picked hour by its time: the first one drawn may be another later.
  time = null;
  drawn = 0;

  constructor(name) {
    this.name = name;
    this.value = html('b', { className: 'number' });
    this.text = html('span', { className: 'say' });
    this.stat = html('p', { className: 'stat' }, this.value, this.text);
    this.host = html('div');
    this.root = html('div', { className: 'day-chart' }, this.stat, this.host);
  }

  update(page, model = dayModel(page, this.name)) {
    this.model = model;
    this.day = statOf(page, this.name);
    const { says, ...picture } = model;
    keep(this.host, picture, () => {
      if (!model.entries.length) return [];
      const turn = ++this.drawn;
      const picked = says.findIndex((s) => s.time === this.time);
      const chart = bars({
        ...picture, picked: picked < 0 ? null : picked,
        write: (v) => page.number(v, 1), words: page.words,
        // A chart that is replaced loses the focus and would take the hour back.
        onPick: (at) => {
          if (turn !== this.drawn) return;
          this.time = says[at]?.time ?? null;
          this.show();
        },
      });
      // So that keyboard users stay on it when it is drawn anew.
      chart.firstChild.dataset.focus = `hours-${this.name}`;
      return [chart];
    });
    this.show();
  }

  show() {
    const said = this.model.says.find((s) => s.time === this.time) ?? this.day;
    this.stat.hidden = !said;
    this.value.textContent = said?.value ?? '';
    this.text.textContent = said?.text ?? '';
  }
}

/** The chart, or why there is none; and a way to try again when today could not be read. */
export function courseIn({ insight, words, card }, name, chart) {
  const today = name === 'today';
  const unread = today && insight.settled && !insight.day;
  const waiting = today && !insight.settled;
  const drawn = chart.model.entries.length > 0;
  return [
    unread ? failure(words, { what: words('noDay'), why: words('noDayWhy'), retry: () => card.retry() }) : null,
    chart.root,
    waiting && !drawn ? shapes(words, ['100%', '170px']) : null,
    drawn || unread || waiting ? null : html('p', { className: 'muted', textContent: words(today ? 'noChart' : 'noCurve') }),
  ];
}

/** The box of today: its course and, with a forecast, what tomorrow brings; kept in `host`. */
export function fillDayBox(page, chart, host, title = page.words('dayTitle')) {
  const { words, number, insight } = page;
  const { day, values: { tomorrow } } = insight;
  const chosen = isChosen(page);
  chart.update(page);
  const pairs = !chosen || tomorrow === null ? [] : [[words('rowTomorrow'), words('about', { value: `${number(tomorrow, 1)}\u00a0kWh` })]];
  const state = [chart.model.entries.length > 0, insight.settled, Boolean(day)];
  keep(host, [pairs, state], () => [box(title,
    ...courseIn(page, 'today', chart),
    pairs.length ? rows(pairs) : null)]);
}
