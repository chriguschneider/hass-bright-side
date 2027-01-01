// The first tab, beside the card: the verdict, what needs a look, the
// forecast in numbers and which data is there.

import { atSunrise } from './day.js';
import { box, button, keep, rows, SETTINGS } from './page-parts.js';
import { reviewOf, verdictOf } from './page-review.js';
import { html, svg } from './picture.js';

// Minutes after which a forecast that is read every hour is late.
const LATE = 180;

const SOURCES = { open_meteo: 'Open-Meteo', meteoswiss: 'MeteoSwiss' };

/** The icon of Bright Side, as in docs/images/icon.svg. */
function icon() {
  const line = (d, stroke, width, more = {}) =>
    svg('path', { d, stroke, fill: 'none', 'stroke-width': width, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', ...more });
  return svg('svg', { class: 'icon', viewBox: '0 0 256 256', 'aria-hidden': 'true' },
    svg('rect', { width: 256, height: 256, rx: 56, fill: '#44739e' }),
    svg('circle', { cx: 62, cy: 68, r: 24, fill: '#ffd700' }),
    line('M62 33V31M27 68H25M37 43L35 41M87 43L89 41M37 93L35 95', '#ffd700', 10),
    svg('g', { transform: 'rotate(7 122 222)' },
      svg('path', { d: 'M66 142L122 94L178 142V210Q178 222 166 222H78Q66 222 66 210Z', fill: '#fff' }),
      line('M122 92L198 156', '#84d1fd', 19),
      line('M46 156L122 92', '#ff9800', 19),
      line('M88 158Q98 144 108 158M136 158Q146 144 156 158', '#44739e', 10),
      svg('circle', { cx: 134, cy: 188, r: 12, fill: '#44739e' })),
    line('M204 96V44Q210 60 224 64', '#fff', 11),
    svg('ellipse', { cx: 191, cy: 98, rx: 18, ry: 14, fill: '#fff' }));
}

export class TodayTab {
  constructor(page) {
    this.page = page;
    this.verdict = html('section', { attributes: { role: 'status' } });
    this.looks = html('div');
    this.note = html('p', { className: 'note', attributes: { role: 'status' } });
    this.forecast = html('div');
    this.data = html('div');
    this.root = html('div', { className: 'side' }, this.verdict, this.looks, this.note, this.forecast, this.data);
  }

  update() {
    const { insight, info, hass } = this.page;
    const { plant, day, sun, values } = insight;
    const faults = new Map(plant.surfaces.map((s) => [s.id, hass.states[s.weak_panel]?.attributes?.panels ?? []]));
    this.review = reviewOf(insight, faults, hass.config ?? {});
    this.fillVerdict(values);
    this.fillLooks(values);
    this.fillForecast(plant.forecast, day, sun, values);
    this.fillData(info, values, insight.cells.length);
  }

  fillVerdict(values) {
    const { words } = this.page;
    const { title, text, sure } = verdictOf(this.review, values);
    keep(this.verdict, [title, text, sure], () => {
      this.verdict.className = sure ? 'box verdict' : 'box verdict unsure';
      return [icon(), html('div', {}, html('h2', { textContent: words(...title) }), html('p', { textContent: words(...text) }))];
    });
  }

  fillLooks(values) {
    const { words, admin, number, clock } = this.page;
    const { looks } = this.review;
    const items = looks.map(({ cell, now, time, own, best, silent, fault }) => {
      const name = `${cell.surface.name} ${cell.label}`;
      const said = own === undefined ? [] : [words(now ? 'weakNow' : 'weakThen', {
        own: number(own), best: number(best.value), label: best.cell.label, time: clock(Math.round(time / 900_000) * 900_000),
      })];
      if (silent) said.push(words(silent === 'now' ? 'silentNow' : 'silentToday'));
      if (fault) said.push(words('fault'));
      return { key: cell.key, name, said: said.join(' '), now: Boolean(now) && values.up };
    });
    // Only what was weak and is not now: nothing to measure its shade with.
    const later = admin && items.some((i) => !i.now) && looks.some((l) => l.own !== undefined && !l.now);
    keep(this.looks, [items, later, admin], () => !items.length ? [] : [box(words('looks'),
      ...items.map(({ key, name, said, now }) => {
        const { cell } = looks.find((l) => l.cell.key === key);
        return html('div', { className: 'look' },
          html('h3', { textContent: name }),
          html('p', { textContent: said }),
          html('div', { className: 'buttons' },
            admin && now ? button({
              text: words('accept'), label: words('acceptOf', { panel: name }), focus: `accept ${key}`, run: () => this.accept(cell),
            }) : null,
            button({
              text: words('show'), label: words('showPanel', { panel: name }), focus: `show ${key}`,
              run: (from) => this.page.card.openCell(key, from),
            })));
      }),
      later ? html('p', { className: 'muted', textContent: words('acceptLater') }) : null,
    )]);
  }

  async accept(cell) {
    const said = await this.page.card.correct(cell, 'accept');
    // Outside of the box: the panel it is about may just have left it.
    this.note.textContent = `${cell.surface.name} ${cell.label}: ${said}`;
    this.page.update();
  }

  fillForecast(sensors, day, sun, { delivered, remaining, tomorrow, over }) {
    const { words, number } = this.page;
    const kwh = (value) => `${number(value, 1)} kWh`;
    const about = (value) => words('about', { value: kwh(value) });
    const morning = sensors.today ? atSunrise(day, sensors.today, sun?.rise) : null;
    const pairs = [
      ...(morning === null ? [] : [[words('rowMorning'), kwh(morning)]]),
      ...(delivered === null ? [] : [[words('rowDelivered'), kwh(delivered)]]),
      ...(over || remaining === null ? [] : [[words('rowToCome'), about(remaining)]]),
      ...(tomorrow === null ? [] : [[words('rowTomorrow'), about(tomorrow)]]),
    ];
    // Without a forecast only the delivered energy is left, and the card shows that.
    const any = sensors.today && pairs.length;
    keep(this.forecast, [Boolean(any), pairs], () => (any ? [box(words('tabForecast'), rows(pairs))] : []));
  }

  fillData(info, { up }, count) {
    const { words, admin, go } = this.page;
    const { reports } = this.review;
    const panels =
      reports === count ? ['yes', words('allReport', { count })]
      : reports ? ['no', words('someReport', { good: reports, count })]
      : !up ? ['rest', words('nightSilent')]
      // At dawn nobody has a value yet, and nothing is wrong.
      : [this.review.mute ? 'no' : 'rest', words('noneReport')];
    const source = SOURCES[info?.forecast?.source];
    const age = info?.forecast?.age ?? null;
    const forecast =
      !info?.forecast ? ['off', words('notChosen')]
      : age === null ? ['no', words('noForecastNow', { source })]
      : age < LATE ? ['yes', words('minutesOld', { source, value: age })]
      : ['no', words('hoursOld', { source, value: Math.round(age / 60) })];
    const station =
      !info?.station ? ['off', words('notChosen')]
      : info.station.reports ? ['yes', words('stationReports')]
      : ['no', words('stationSilent')];
    const inputs = [['dataPanels', panels], ...(info ? [['dataForecast', forecast], ['dataStation', station]] : [])];
    const missing = inputs.some(([, [state]]) => state === 'off' || state === 'no');
    keep(this.data, [inputs, admin], () => [box(words('data'),
      rows(inputs.map(([name, [state, text]]) => [
        words(name), html('span', { className: `state ${state}` }, html('i', { attributes: { 'aria-hidden': 'true' } }), text),
      ])),
      missing && admin ? go(SETTINGS, words('openSettings'), 'settings') : null,
    )]);
  }
}
