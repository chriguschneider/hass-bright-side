// The first tab: how the panels are doing, what needs somebody, and below or
// beside the house the course of the day and which data is there.

import { topOf } from './chart.js';
import { atSunrise } from './day.js';
import { mark } from './icons.js';
import { courseIn, courseModel, isChosen, slotsOf, sumOf } from './page-day.js';
import { box, button, Chart, failure, keep, lines, outcome, rows, SETTINGS } from './page-parts.js';
import { verdictOf } from './page-review.js';
import { html, quipped } from './picture.js';

// Minutes after which a forecast that is read every hour is late.
const LATE = 180;
// How many panels are listed at once. On a phone the house comes below them
// and has to stay within reach.
const FEW = { small: 2, wide: 4 };
// How long it stays there what came of a button, in milliseconds.
const TOLD = 3 * 60_000;

const SOURCES = { open_meteo: 'Open-Meteo', meteoswiss: 'MeteoSwiss' };

/** A panel, or a surface that is measured as a whole. */
const nameOf = ({ surface, label }) => (label ? `${surface.name} ${label}` : surface.name);

export class TodayTab {
  // Whether all panels that need a look are listed.
  all = false;
  // Until when `note` is true enough to be there.
  until = null;
  // The panel that is lit: under the mouse, with the focus of the keyboard, or
  // tapped. Its key and that of its row are the same.
  pointed = { hover: null, focus: null, tap: null };
  // The rows of "Needs you" by the key of their panel.
  listed = new Map();

  constructor(page) {
    this.page = page;
    this.verdict = html('section', { attributes: { role: 'status' } });
    this.looks = html('div');
    this.note = html('p', { className: 'note', attributes: { role: 'status' } });
    this.needs = html('div', { className: 'needs' }, this.looks, this.note);
    this.chart = new Chart();
    this.day = html('div');
    this.data = html('div');
    // What comes before the house, and what after it.
    this.before = [this.verdict, this.needs];
    this.root = html('div', { className: 'side' }, this.day, this.data);
  }

  /** Somebody goes to another tab. */
  leave() {
    this.pointed = { hover: null, focus: null, tap: null };
    this.light();
    this.until = null;
    this.note.replaceChildren();
  }

  update() {
    if (this.until !== null && Date.now() >= this.until) this.leave();
    const { insight, review, lost, clock } = this.page;
    const { values, settled, day } = insight;
    this.fillVerdict(verdictOf(review, values, { settled, missing: settled && !day, offline: lost && clock(lost) }));
    this.fillLooks(settled ? review.looks : []);
    // A panel that left the list is not lit any more.
    for (const [by, key] of Object.entries(this.pointed)) {
      if (key && !this.listed.has(key)) this.pointed[by] = null;
    }
    this.light();
    this.fillDay();
    this.fillData(values, insight.cells.length);
    this.needs.hidden = !this.note.textContent && !this.looks.childElementCount;
  }

  fillVerdict({ state, title, text }) {
    const { words } = this.page;
    const said = this.page.quips && state === 'ok' ? words('quipAll') : null;
    keep(this.verdict, [state, title, text, said], () => {
      this.verdict.className = `status ${state}`;
      return [mark(state), html('div', {},
        quipped(html('h2', { textContent: words(...title) }), said), html('p', { textContent: words(...text) }))];
    });
  }

  /** What is the matter with a panel: one line, and what it is known from. */
  say({ cell, now, time, own, best, silent, fault }) {
    const { words, number, clock } = this.page;
    const said = own === undefined ? [] : [words(now ? 'weakNow' : 'weakThen', {
      own: number(own), best: number(best.value), label: best.cell.label, time: clock(Math.round(time / 900_000) * 900_000),
    })];
    if (silent) said.push(words(silent === 'now' ? 'silentNow' : 'silentToday'));
    if (fault) said.push(words('fault'));
    const title = silent ? 'looksSilent' : own === undefined ? 'looksFault' : now ? 'looksWeak' : 'looksWeakThen';
    return { title: words(title, { panel: nameOf(cell) }), text: said.join(' ') };
  }

  /** From a row or from the card: which panel `by` is on, null for none. */
  point({ by, key }) {
    const own = this.listed.has(key) ? key : null;
    if (this.pointed[by] === own) return;
    this.pointed[by] = own;
    this.light();
  }

  /** A tap on a row lights its panel and brings it into view, a second one ends that. */
  tap(key) {
    const on = this.pointed.tap !== key;
    this.pointed.tap = on ? key : null;
    // The browser may report a hover for the finger; that is not a mouse.
    this.pointed.hover = null;
    this.light(on);
  }

  light(reveal = false) {
    const { hover, focus, tap } = this.pointed;
    const key = hover ?? focus ?? tap;
    for (const [own, row] of this.listed) row.classList.toggle('spot', own === key);
    this.page.card.highlight?.(key, { reveal });
  }

  /** What makes a row belong to its panel. */
  link(row, key) {
    const over = (own) => (event) => {
      if (event.pointerType === 'mouse') this.point({ by: 'hover', key: own });
    };
    row.addEventListener('pointerenter', over(key));
    row.addEventListener('pointerleave', over(null));
    row.addEventListener('focusin', (event) => {
      if (event.target.matches?.(':focus-visible') ?? true) this.point({ by: 'focus', key });
    });
    row.addEventListener('focusout', () => this.point({ by: 'focus', key: null }));
    // A mouse is on the row already; the buttons keep what they do.
    let finger = false;
    row.addEventListener('pointerdown', (event) => (finger = event.pointerType !== 'mouse'));
    row.addEventListener('click', (event) => {
      if (finger && !event.target.closest?.('button, a')) this.tap(key);
    });
    this.listed.set(key, row);
    return row;
  }

  fillLooks(looks) {
    const { words, admin, small, card, quips } = this.page;
    const items = looks.map((look) => ({
      key: look.cell.key, name: nameOf(look.cell), weak: !look.silent, ...this.say(look), may: Boolean(look.now) && card.mayAccept(look.cell),
    }));
    // Weak, and right now there is nothing to measure its shade with.
    const later = admin && looks.some((l, i) => l.own !== undefined && !items[i].may);
    const few = small ? FEW.small : FEW.wide;
    // One more line is no longer than the button that would show it.
    const shown = this.all || items.length <= few + 1 ? items : items.slice(0, few);
    // One joke is enough: beside the first panel that is weak, not a silent one.
    const joked = quips ? shown.find((item) => item.weak)?.key : undefined;
    keep(this.looks, [items, shown.length, later, admin, joked], () => {
      this.listed = new Map();
      return !items.length ? [] : [box(words('looks'),
      ...shown.map(({ key, name, title, text, may }) => {
        const { cell } = looks.find((l) => l.cell.key === key);
        return this.link(html('div', { className: 'row look' },
          mark('notice'),
          lines(title, text, key === joked ? words('quipWeak') : null),
          html('div', { className: 'buttons' },
            may ? button({
              text: words('acceptShort'), label: words('acceptOf', { panel: name }), focus: `accept ${key}`, sure: card.question('accept', name),
              run: () => this.accept(cell),
            }) : null,
            button({
              text: words('show'), label: words('showPanel', { panel: name }), className: items.length === 1 ? 'main' : '', focus: `show ${key}`,
              run: (from) => card.openCell(key, from),
            }))), key);
      }),
      shown.length < items.length ? html('div', { className: 'buttons' }, button({
        text: words('showAll', { count: items.length }), className: 'plain', focus: 'all', run: () => this.showAll(items[few].key),
      })) : null,
      later ? html('p', { className: 'small muted later', textContent: words('acceptLater') }) : null,
    )];
    });
  }

  showAll(next) {
    this.all = true;
    this.update();
    this.looks.querySelector(`[data-focus="${CSS.escape(`show ${next}`)}"]`)?.focus({ preventScroll: true });
  }

  async accept(cell) {
    const { ok, text } = await this.page.card.correct(cell, 'accept');
    // Outside of the box: the panel it is about may just have left it.
    this.note.replaceChildren(...outcome({ ok, text: `${nameOf(cell)}: ${text}` }));
    this.until = Date.now() + TOLD;
    this.page.update();
  }

  fillDay() {
    const { page } = this;
    const { words, number, insight } = page;
    const { day, sun, plant: { forecast: sensors }, values: { tomorrow } } = insight;
    const chosen = isChosen(page);
    const slots = slotsOf(page, 'today');
    const morning = sensors.today ? atSunrise(day, sensors.today, sun?.rise) : null;
    const pairs = [
      ...(morning === null ? [] : [[words('rowMorning'), `${number(morning, 1)}\u00a0kWh`]]),
      ...(!chosen || tomorrow === null ? [] : [[words('rowTomorrow'), words('about', { value: `${number(tomorrow, 1)}\u00a0kWh` })]]),
    ];
    const sum = sumOf(page, 'today');
    const state = [slots.length > 0, insight.settled, Boolean(day)];
    const { over } = insight.values;
    const said = over && page.quips ? words('quipSunSet') : null;
    keep(this.day, [sum, pairs, state, over, said], () => [box([words('dayTitle'), sum],
      over ? quipped(html('p', { className: 'muted set', textContent: words('sunHasSet') }), said) : null,
      ...courseIn(page, 'today', slots, this.chart),
      pairs.length ? rows(pairs) : null)]);
    if (slots.length) this.chart.update(courseModel(page, 'today', slots, topOf(slots)));
  }

  fillData({ up }, count) {
    const { words, admin, go, info, failed, review: { reports, mute } } = this.page;
    const panels =
      reports === count ? ['ok', words('allReport', { count })]
      : reports ? ['notice', words('someReport', { good: reports, count })]
      : !up ? ['unknown', words('nightSilent')]
      // At dawn nobody has a value yet, and nothing is wrong.
      : [mute ? 'problem' : 'unknown', words('noneReport')];
    const source = SOURCES[info?.forecast?.source];
    const age = info?.forecast?.age ?? null;
    const forecast =
      !info?.forecast ? [null, words('notChosen')]
      : age === null ? ['notice', words('noForecastNow', { source })]
      : age < LATE ? ['ok', words('minutesOld', { source, value: age })]
      : ['notice', words('hoursOld', { source, value: Math.round(age / 60) })];
    const station =
      !info?.station ? [null, words('notChosen')]
      : info.station.reports ? ['ok', words('stationReports')]
      : ['notice', words('stationSilent')];
    const inputs = [['dataPanels', panels], ...(info ? [['dataForecast', forecast], ['dataStation', station]] : [])];
    const missing = inputs.some(([, [state]]) => state === null || state === 'notice' || state === 'problem');
    keep(this.data, [inputs, admin, failed], () => [box(words('data'),
      rows(inputs.map(([name, [state, text]]) => [
        words(name), html('span', { className: 'state' }, state && mark(state), text),
      ])),
      failed ? failure(words, { what: words('noInputs'), why: failed, retry: () => this.page.refresh() }) : null,
      missing && admin ? go(SETTINGS, words('openSettings'), 'settings', 'button') : null,
    )]);
  }
}
