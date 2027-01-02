// A view of Solar: today and tomorrow, measured next to expected, and how good
// the forecast of the last days was.

import { languageOf } from './format.js';
import { hitsOf } from './page-course.js';
import { courseIn, DayChart, isChosen } from './page-day.js';
import { box, Chart, empty, failure, keep, topOf } from './page-parts.js';
import { html } from './picture.js';

export class ForecastTab {
  constructor(page) {
    this.page = page;
    this.charts = { today: new DayChart('today'), tomorrow: new DayChart('tomorrow'), hits: new Chart() };
    this.boxes = { today: html('div'), tomorrow: html('div') };
    this.days = html('div', { className: 'two' }, this.boxes.today, this.boxes.tomorrow);
    this.hits = html('div');
    this.noSource = html('div');
    this.root = html('div', { className: 'stack' }, this.noSource, this.days, this.hits);
  }

  update() {
    const { words, admin, go, plantId, score, failed } = this.page;
    const chosen = isChosen(this.page);
    keep(this.noSource, [chosen, admin], () => (chosen ? [] : [
      empty(words(admin ? 'noSource' : 'noSourceAsk'), admin ? go(this.page.address('setup', plantId, 'weather'), words('chooseSource'), 'source', 'button main') : null)]));
    this.day('today');
    this.boxes.tomorrow.hidden = !chosen;
    if (chosen) this.day('tomorrow');
    if (chosen && score) this.fillHits(hitsOf(score));
    else {
      keep(this.hits, [chosen, failed], () => (!chosen || !failed ? [] : [box(words('hits'),
        failure(words, { what: words('noScore'), why: failed, retry: () => this.page.refresh() }))]));
    }
  }

  day(name) {
    const { page } = this;
    const { words, insight } = page;
    const chart = this.charts[name];
    chart.update(page);
    const state = [chart.model.entries.length > 0, insight.settled, Boolean(insight.day)];
    keep(this.boxes[name], state, () => [box(words(name), ...courseIn(page, name, chart))]);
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
