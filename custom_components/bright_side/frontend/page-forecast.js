// A view of Solar: today and tomorrow, measured next to expected, and how good
// the forecast of the last days was.

import { languageOf } from './format.js';
import { hitsOf } from './page-course.js';
import { courseIn, courseModel, isChosen, slotsOf, sumOf } from './page-day.js';
import { box, Chart, empty, failure, keep, SETTINGS, topOf } from './page-parts.js';
import { html } from './picture.js';

export class ForecastTab {
  constructor(page) {
    this.page = page;
    this.charts = { today: new Chart(), tomorrow: new Chart(), hits: new Chart() };
    this.boxes = { today: html('div'), tomorrow: html('div') };
    this.days = html('div', { className: 'two' }, this.boxes.today, this.boxes.tomorrow);
    this.hits = html('div');
    this.noSource = html('div');
    this.root = html('div', { className: 'stack' }, this.noSource, this.days, this.hits);
  }

  update() {
    const { words, admin, go, score, failed } = this.page;
    const chosen = isChosen(this.page);
    keep(this.noSource, [chosen, admin], () => (chosen ? [] : [
      empty(words(admin ? 'noSource' : 'noSourceAsk'), admin ? go(SETTINGS, words('openSettings'), 'settings', 'button main') : null)]));
    const courses = { today: slotsOf(this.page, 'today'), tomorrow: chosen ? slotsOf(this.page, 'tomorrow') : [] };
    // One scale for both, so that they can be compared.
    const top = topOf(courses.today, courses.tomorrow);
    this.day('today', courses.today, top);
    this.boxes.tomorrow.hidden = !chosen;
    if (chosen) this.day('tomorrow', courses.tomorrow, top);
    if (chosen && score) this.fillHits(hitsOf(score));
    else {
      keep(this.hits, [chosen, failed], () => (!chosen || !failed ? [] : [box(words('hits'),
        failure(words, { what: words('noScore'), why: failed, retry: () => this.page.refresh() }))]));
    }
  }

  day(name, slots, top) {
    const { page } = this;
    const { words, number, insight } = page;
    const { delivered, over } = insight.values;
    const measured = name !== 'today' || delivered === null ? null
      : words(over ? 'measuredAll' : 'soFar', { value: number(delivered, 1) });
    const sum = sumOf(page, name);
    const state = [slots.length > 0, insight.settled, Boolean(insight.day)];
    keep(this.boxes[name], [sum, measured, state], () => [box([words(name), sum],
      measured ? html('p', { className: 'muted', textContent: measured }) : null,
      ...courseIn(page, name, slots, this.charts[name]))]);
    if (slots.length) this.charts[name].update(courseModel(page, name, slots, top));
  }

  fillHits({ window, counted, throttled, incomplete, error, leans, bias, days }) {
    const { words, number, hass } = this.page;
    const percent = (value) => number(Math.abs(value) * 100);
    const left = [[throttled, 'outCurtailed'], [incomplete, 'outMissing']].filter(([n]) => n);
    const facts = [
      ['counted', words('countedOf', { count: counted, all: window }), ''],
      ...(error === null ? [] : [['error', `${percent(error)}\u00a0%`, words('errorText')]]),
      ...(leans === null ? [] : [['leaning', `${bias < 0 ? '−' : '+'}${percent(bias)}\u00a0%`,
        words({ high: 'leansHigh', low: 'leansLow', even: 'leansEven' }[leans])]]),
      ['leftOut', number(throttled + incomplete), left.map(([n, key]) => `${number(n)}: ${words(key)}`).join('\n')],
    ];
    keep(this.hits, [facts, counted > 0], () => [box(words('hits'),
      html('p', { className: 'muted', textContent: words('hitsText', { count: window }) }),
      html('dl', { className: 'facts' }, ...facts.map(([name, value, text]) =>
        html('div', {}, html('dt', { textContent: words(name) }), html('dd', {}, html('b', { textContent: value }), html('span', { textContent: text }))))),
      counted ? this.charts.hits.root : html('p', { textContent: words('nobodyCounted') }))]);
    if (!counted) return;
    const date = new Intl.DateTimeFormat(languageOf(hass), { day: 'numeric', month: 'short', timeZone: 'UTC' });
    const slots = days.map(({ day, left_out: why, forecast, measured }) => ({
      name: date.format(new Date(`${day}T12:00:00Z`)), measured, expected: forecast, compared: null, unknown: measured === null,
      note: why ? words(why === 'curtailed' ? 'outCurtailed' : 'outMissing') : null,
    }));
    this.charts.hits.update({
      slots, top: topOf(slots), unit: 'kWh', pairs: true,
      ticks: slots.flatMap(({ name }, i) => (i % Math.ceil(slots.length / 4) === 0 ? [[i, name]] : [])),
      write: (v) => number(v, 1),
      names: { measured: words('measured'), expected: words('expected'), unknown: words('noData'), note: words('leftOutKey') },
      label: words('hitsLabel'),
    });
  }
}
