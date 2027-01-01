// The course of a day as it is drawn on the page: today on the first tab,
// today and tomorrow on the one of the forecast.

import { placeOf, ticksOf } from './chart.js';
import { curveOf, numberOf } from './day.js';
import { clockIn } from './format.js';
import { courseOf } from './page-course.js';
import { failure } from './page-parts.js';
import { html } from './picture.js';

/** Whether a source for the forecast is chosen. */
export const isChosen = ({ info, insight }) => Boolean(info?.forecast ?? insight.plant.forecast.today);

/** The quarters of today or tomorrow. */
export function slotsOf({ insight, hass }, name) {
  const curve = curveOf(hass.states[insight.plant.forecast[name]]?.attributes?.watts);
  const place = hass.config;
  if (name !== 'today') return courseOf(curve, { place });
  return courseOf(curve, { day: insight.day, ids: insight.cells.map((c) => c.power).filter(Boolean), place });
}

/** "about 12.3 kWh" for a whole day, or nothing. */
export function sumOf({ insight, hass, words, number }, name) {
  const id = insight.plant.forecast[name];
  const value = id ? numberOf(hass.states[id]) : null;
  return value === null ? undefined : words('about', { value: `${number(value, 1)} kWh` });
}

/** What the chart draws. */
export function courseModel({ hass, words, clock, number }, name, slots, top) {
  return {
    slots: slots.map((slot) => ({ ...slot, name: clock(slot.time), note: null })),
    top, unit: 'W', now: placeOf(Date.now(), slots),
    ticks: ticksOf(slots, hass, (time) => clockIn(hass, time, true), slots.length > 12 * 4 ? 3 : 2),
    write: (v) => number(v),
    names: { measured: words('measured'), expected: words('expected'), compared: words('latestForecast'), unknown: words('noData') },
    label: `${words(name)}: ${words('courseLabel')}`,
  };
}

/** The chart, or why there is none; and a way to try again when today could not be read. */
export function courseIn({ insight, words, card }, name, slots, chart) {
  const unread = name === 'today' && insight.settled && !insight.day;
  return [
    unread ? failure(words, { what: words('noDay'), why: words('noDayWhy'), retry: () => card.retry() }) : null,
    slots.length ? chart.root : null,
    slots.length || unread ? null : html('p', { className: 'muted', textContent: words(name === 'today' ? 'noChart' : 'noCurve') }),
  ];
}
