// The first tab: how the panels are doing, what needs somebody, and below or
// beside the house the course of the day and which data is there.

import { within } from './day.js';
import { reasonOf } from './changes.js';
import { languageOf } from './format.js';
import { mark } from './icons.js';
import { courseIn, DayChart, isChosen } from './page-day.js';
import { box, button, failure, keep, lines, outcome, rows, SETTINGS } from './page-parts.js';
import { verdictOf } from './page-review.js';
import { html, surfaceOf } from './picture.js';

// Minutes after which a forecast that is read every hour is late.
const LATE = 180;
// How many panels are listed at once. On a phone the house comes below them
// and has to stay within reach.
const FEW = { small: 2, wide: 4 };
// How long it stays there what came of a button, in milliseconds.
const TOLD = 3 * 60_000;

const SOURCES = { open_meteo: 'Open-Meteo', meteoswiss: 'MeteoSwiss' };

const nameOf = ({ surface, label }) => `${surface.name} ${label}`;

/** A title as a sentence among others. */
const stopped = (said) => (/[.!?…]$/.test(said) ? said : `${said}.`);

export class TodayTab {
  // Whether all panels that need a look are listed.
  all = false;
  // Until when `note` is true enough to be there.
  until = null;
  // What is lit: under the mouse, with the focus of the keyboard, or tapped. The
  // keys of the rows; a surface on the house has all of its own.
  pointed = { hover: [], focus: [], tap: [] };
  // The rows of "Needs you" by the key of their panel.
  listed = new Map();

  constructor(page) {
    this.page = page;
    this.verdict = html('section', { attributes: { role: 'status' } });
    this.looks = html('div');
    this.note = html('p', { className: 'note', attributes: { role: 'status' } });
    // Takes the focus when the last row is gone.
    this.note.tabIndex = -1;
    this.needs = html('div', { className: 'needs' }, this.looks, this.note);
    this.chart = new DayChart('today');
    this.day = html('div');
    this.data = html('div');
    // What comes before the house, and what after it.
    this.before = [this.verdict, this.needs];
    this.root = html('div', { className: 'side' }, this.day, this.data);
  }

  /** Somebody goes to another tab. */
  leave() {
    this.pointed = { hover: [], focus: [], tap: [] };
    this.light();
    this.until = null;
    this.note.replaceChildren();
  }

  update() {
    if (this.until !== null && Date.now() >= this.until) this.leave();
    const { insight, review, lost, clock, info, failed } = this.page;
    const { values, settled, day, shading } = insight;
    this.fillVerdict(verdictOf(review, values, {
      info, failed, shading, settled, missing: settled && !day, offline: lost && clock(lost),
    }));
    this.fillLooks(settled ? review.looks : []);
    // A panel that left the list is not lit any more.
    for (const [by, keys] of Object.entries(this.pointed)) this.pointed[by] = keys.filter((key) => this.listed.has(key));
    this.light();
    this.fillDay();
    this.fillData(values, insight.cells.length);
    this.needs.hidden = !this.note.textContent && !this.note.childElementCount && !this.looks.childElementCount;
  }

  /** The status; with humour a short reference is its title, and the plain sentence stands below. */
  fillVerdict(verdict) {
    // A plant with a single panel has no verdict, and no empty box either.
    this.verdict.hidden = !verdict;
    if (!verdict) return;
    const { words, quips } = this.page;
    const { state, title, text, quip } = verdict;
    const said = quips && quip ? words(quip) : null;
    const plain = (said ? [title, ...text] : text).map((part) => stopped(words(...part))).join(' ');
    keep(this.verdict, [state, said ?? words(...title), plain], () => {
      this.verdict.className = `status ${state}`;
      return [mark(state), html('div', {},
        html('h2', { textContent: said ?? words(...title) }), plain ? html('p', { textContent: plain }) : null)];
    });
  }

  /** From a row or from the card: which panel or surface `by` is on, null for none. */
  point({ by, key, surface }) {
    const own = [...this.listed.keys()].filter((k) => k === key || surfaceOf(k) === surface);
    if (String(this.pointed[by]) === String(own)) return;
    this.pointed[by] = own;
    this.light();
  }

  /** A tap on a row lights its surface and brings it into view, a second one ends that. */
  tap(key) {
    const on = !this.pointed.tap.includes(key);
    this.pointed.tap = on ? [key] : [];
    // The browser may report a hover for the finger; that is not a mouse.
    this.pointed.hover = [];
    this.light(on);
  }

  light(reveal = false) {
    const { hover, focus, tap } = this.pointed;
    const keys = [hover, focus, tap].find((some) => some.length) ?? [];
    for (const [own, row] of this.listed) row.classList.toggle('spot', keys.includes(own));
    // All of them are on the same surface.
    this.page.card.highlight?.(keys[0] ?? null, { reveal });
  }

  /** What makes a row belong to its surface. */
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
    const { words, number, admin, small, card, quips } = this.page;
    const items = looks.map(({ cell, kind, days, loss }) => {
      const panel = nameOf(cell);
      const nothing = kind === 'nothing';
      return {
        key: cell.key, name: panel, nothing,
        title: words(nothing ? 'looksNothing' : 'looksFault', { panel, days }),
        text: nothing ? words('nothingDo') : words('weakDo', { value: number(Math.round(loss * 100)) }),
        may: !nothing && card.mayAccept(cell),
      };
    });
    // Weak, and right now there is nothing to measure its shade with.
    const hint = admin && items.some((item) => !item.nothing && !item.may);
    const few = small ? FEW.small : FEW.wide;
    // One more line is no longer than the button that would show it.
    const shown = this.all || items.length <= few + 1 ? items : items.slice(0, few);
    // One joke is enough: beside the first panel that delivers nothing.
    const joked = quips ? shown.find((item) => item.nothing)?.key : undefined;
    keep(this.looks, [items, shown.length, hint, admin, joked], () => {
      this.listed = new Map();
      return !items.length ? [] : [box(words('looks'),
      ...shown.map(({ key, name, title, text, may }) => {
        const { cell } = looks.find((l) => l.cell.key === key);
        return this.link(html('div', { className: 'row look' },
          mark('notice'),
          lines(title, text, key === joked ? words('quipWeak') : null),
          html('div', { className: 'buttons' },
            button({
              text: words('show'), label: words('showPanel', { panel: name }), className: items.length === 1 ? 'main' : '', focus: `show ${key}`,
              run: () => this.page.showPanel(key),
            }),
            admin ? button({
              text: words('askLater'), label: words('askLaterOf', { panel: name }), focus: `later ${key}`, run: () => this.askLater(cell),
            }) : null,
            may ? button({
              text: words('acceptShort'), label: words('acceptOf', { panel: name }), focus: `accept ${key}`, sure: card.question('accept', name),
              run: () => this.accept(cell),
            }) : null)), key);
      }),
      shown.length < items.length ? html('div', { className: 'buttons' }, button({
        text: words('showAll', { count: items.length }), className: 'plain', focus: 'all', run: () => this.showAll(items[few].key),
      })) : null,
      hint ? html('p', { className: 'small muted later', textContent: words('acceptLater') }) : null,
    )];
    });
  }

  showAll(next) {
    this.all = true;
    this.update();
    this.looks.querySelector(`[data-focus="${CSS.escape(`show ${next}`)}"]`)?.focus({ preventScroll: true });
  }

  /** Have the integration leave a panel out of the list for a week. */
  setAside({ surface, label }) {
    const { hass, insight } = this.page;
    return within(hass.callWS({ type: 'bright_side/attention/later', entry_id: insight.plant.entry_id, surface: surface.id, panel: label }));
  }

  async askLater(cell) {
    const { words } = this.page;
    let until;
    try {
      ({ until } = await this.setAside(cell));
    } catch (error) {
      return this.tell(cell, { ok: false, text: reasonOf(error, words) });
    }
    const date = new Intl.DateTimeFormat(languageOf(this.page.hass), { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' })
      .format(Date.parse(`${until}T12:00:00Z`));
    this.drop(cell, { ok: true, text: words('laterUntil', { date }) });
  }

  async accept(cell) {
    const said = await this.page.card.correct(cell, 'accept');
    if (!said.ok) return this.tell(cell, said);
    // The monitor finds the panel weak until sunny days have told it better,
    // and there is nothing left to do about it meanwhile.
    try {
      await this.setAside(cell);
    } catch (error) {
      console.warn('bright-side-page: the panel stays listed', error);
      return this.tell(cell, said);
    }
    this.drop(cell, said);
  }

  /** What came of a button, outside of the box: the panel it is about may just have left it. */
  tell(cell, { ok, text }) {
    this.note.replaceChildren(...outcome({ ok, text: `${nameOf(cell)}: ${text}` }));
    this.until = Date.now() + TOLD;
    this.page.update();
  }

  /** Take the row of a panel away, say why, and go on to the next one. */
  drop(cell, said) {
    const keys = this.page.review.looks.map((l) => l.cell.key);
    const at = keys.indexOf(cell.key);
    const next = keys[at + 1] ?? keys[at - 1];
    this.page.leaveOut(cell);
    this.tell(cell, said);
    const row = next && this.looks.querySelector(`[data-focus="${CSS.escape(`show ${next}`)}"]`);
    (row || this.note).focus({ preventScroll: true });
  }

  fillDay() {
    const { page } = this;
    const { words, number, insight } = page;
    const { day, values: { tomorrow } } = insight;
    const chosen = isChosen(page);
    this.chart.update(page);
    const pairs = !chosen || tomorrow === null ? [] : [[words('rowTomorrow'), words('about', { value: `${number(tomorrow, 1)}\u00a0kWh` })]];
    const state = [this.chart.model.entries.length > 0, insight.settled, Boolean(day)];
    keep(this.day, [pairs, state], () => [box(words('dayTitle'),
      ...courseIn(page, 'today', this.chart),
      pairs.length ? rows(pairs) : null)]);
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
