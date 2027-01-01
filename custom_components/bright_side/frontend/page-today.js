// The first tab: how the panels are doing, what needs somebody, and below or
// beside the house the yield in numbers and which data is there.

import { atSunrise } from './day.js';
import { mark } from './page-icons.js';
import { box, button, keep, rows, SETTINGS } from './page-parts.js';
import { reviewOf, verdictOf } from './page-review.js';
import { html } from './picture.js';

// Minutes after which a forecast that is read every hour is late.
const LATE = 180;
// How many panels are listed at once. On a phone the house comes below them
// and has to stay within reach.
const FEW = { small: 2, wide: 4 };

const SOURCES = { open_meteo: 'Open-Meteo', meteoswiss: 'MeteoSwiss' };

/** A panel, or a surface that is measured as a whole. */
const nameOf = ({ surface, label }) => (label ? `${surface.name} ${label}` : surface.name);

export class TodayTab {
  // Whether all panels that need a look are listed.
  all = false;

  constructor(page) {
    this.page = page;
    this.verdict = html('section', { attributes: { role: 'status' } });
    this.looks = html('div');
    this.note = html('p', { className: 'note', attributes: { role: 'status' } });
    this.needs = html('div', { className: 'needs' }, this.note, this.looks);
    this.forecast = html('div');
    this.data = html('div');
    // What comes before the house, and what after it.
    this.before = [this.verdict, this.needs];
    this.root = html('div', { className: 'side' }, this.forecast, this.data);
  }

  update() {
    const { insight, info, hass, offline } = this.page;
    const { plant, day, sun, values, settled } = insight;
    const faults = new Map(plant.surfaces.map((s) => [s.id, hass.states[s.weak_panel]?.attributes?.panels ?? []]));
    this.review = reviewOf(insight, faults, hass.config ?? {});
    this.fillVerdict(verdictOf(this.review, values, { settled, offline }));
    this.fillLooks(values, settled);
    this.fillForecast(plant.forecast, day, sun, values);
    this.fillData(info, values, insight.cells.length);
    this.needs.hidden = !this.note.textContent && !this.looks.childElementCount;
  }

  fillVerdict({ state, title, text }) {
    const { words } = this.page;
    keep(this.verdict, [state, title, text], () => {
      this.verdict.className = `status ${state}`;
      return [mark(state), html('div', {}, html('h2', { textContent: words(...title) }), html('p', { textContent: words(...text) }))];
    });
  }

  fillLooks(values, settled) {
    const { words, admin, number, clock, small } = this.page;
    // Before the day is there the present alone would be judged.
    const looks = settled ? this.review.looks : [];
    const items = looks.map(({ cell, now, time, own, best, silent, fault }) => {
      const said = own === undefined ? [] : [words(now ? 'weakNow' : 'weakThen', {
        own: number(own), best: number(best.value), label: best.cell.label, time: clock(Math.round(time / 900_000) * 900_000),
      })];
      if (silent) said.push(words(silent === 'now' ? 'silentNow' : 'silentToday'));
      if (fault) said.push(words('fault'));
      return { key: cell.key, name: nameOf(cell), said: said.join(' '), now: Boolean(now) && values.up };
    });
    // Only what was weak and is not now: nothing to measure its shade with.
    const later = admin && items.some((i) => !i.now) && looks.some((l) => l.own !== undefined && !l.now);
    const few = small ? FEW.small : FEW.wide;
    // One more line is no longer than the button that would show it.
    const shown = this.all || items.length <= few + 1 ? items : items.slice(0, few);
    keep(this.looks, [items, shown.length, later, admin], () => !items.length ? [] : [box(words('looks'),
      ...shown.map(({ key, name, said, now }) => {
        const { cell } = looks.find((l) => l.cell.key === key);
        return html('div', { className: 'look' },
          html('h3', { textContent: name }),
          html('p', { textContent: said }),
          html('div', { className: 'buttons' },
            button({
              text: words('show'), label: words('showPanel', { panel: name }), className: 'main', focus: `show ${key}`,
              run: (from) => this.page.card.openCell(key, from),
            }),
            admin && now ? button({
              text: words('acceptShort'), label: words('acceptOf', { panel: name }), focus: `accept ${key}`, run: () => this.accept(cell),
            }) : null));
      }),
      shown.length < items.length ? html('div', { className: 'buttons' }, button({
        text: words('showAll', { count: items.length }), focus: 'all', run: () => this.showAll(items[few].key),
      })) : null,
      later ? html('p', { className: 'small muted', textContent: words('acceptLater') }) : null,
    )]);
  }

  showAll(next) {
    this.all = true;
    this.update();
    this.looks.querySelector(`[data-focus="${CSS.escape(`show ${next}`)}"]`)?.focus({ preventScroll: true });
  }

  async accept(cell) {
    const said = await this.page.card.correct(cell, 'accept');
    // Outside of the box: the panel it is about may just have left it.
    this.note.textContent = `${nameOf(cell)}: ${said}`;
    this.page.update();
  }

  fillForecast(sensors, day, sun, { delivered, remaining, tomorrow, over }) {
    const { words, number } = this.page;
    const kwh = (value) => `${number(value, 1)} kWh`;
    const about = (value) => words('about', { value: kwh(value) });
    const morning = sensors.today ? atSunrise(day, sensors.today, sun?.rise) : null;
    const pairs = [
      ...(delivered === null ? [] : [[words('rowDelivered'), kwh(delivered)]]),
      ...(over || remaining === null ? [] : [[words('rowToCome'), about(remaining)]]),
      ...(morning === null ? [] : [[words('rowMorning'), kwh(morning)]]),
      ...(tomorrow === null ? [] : [[words('rowTomorrow'), about(tomorrow)]]),
    ];
    // Without a forecast only the delivered energy is left, and the card shows that.
    const any = sensors.today && pairs.length;
    keep(this.forecast, [Boolean(any), pairs], () => (any ? [box(words('yield'), rows(pairs))] : []));
  }

  fillData(info, { up }, count) {
    const { words, admin, go } = this.page;
    const { reports } = this.review;
    const panels =
      reports === count ? ['ok', words('allReport', { count })]
      : reports ? ['hint', words('someReport', { good: reports, count })]
      : !up ? ['none', words('nightSilent')]
      // At dawn nobody has a value yet, and nothing is wrong.
      : [this.review.mute ? 'problem' : 'none', words('noneReport')];
    const source = SOURCES[info?.forecast?.source];
    const age = info?.forecast?.age ?? null;
    const forecast =
      !info?.forecast ? ['off', words('notChosen')]
      : age === null ? ['hint', words('noForecastNow', { source })]
      : age < LATE ? ['ok', words('minutesOld', { source, value: age })]
      : ['hint', words('hoursOld', { source, value: Math.round(age / 60) })];
    const station =
      !info?.station ? ['off', words('notChosen')]
      : info.station.reports ? ['ok', words('stationReports')]
      : ['hint', words('stationSilent')];
    const inputs = [['dataPanels', panels], ...(info ? [['dataForecast', forecast], ['dataStation', station]] : [])];
    const missing = inputs.some(([, [state]]) => state !== 'ok' && state !== 'none');
    keep(this.data, [inputs, admin], () => [box(words('data'),
      rows(inputs.map(([name, [state, text]]) => [
        words(name), html('span', { className: 'state' }, mark(state === 'off' ? 'none' : state), text),
      ])),
      missing && admin ? go(SETTINGS, words('openSettings'), 'settings') : null,
    )]);
  }
}
