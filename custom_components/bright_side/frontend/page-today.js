// The first tab: how the panels are doing, what needs somebody, and below or
// beside the house the course of the day. With a sensor for energy also the
// power right now and the tiles that lead on.

import { within } from './day.js';
import { reasonOf } from './changes.js';
import { languageOf } from './format.js';
import { mark } from './icons.js';
import { hasEnergy } from './page-energy-model.js';
import { courseIn, DayChart, isChosen } from './page-day.js';
import { box, button, keep, lines, outcome, rows } from './page-parts.js';
import { verdictOf } from './page-review.js';
import { moneyOf } from './page-energy.js';
import { nowBox, tileLink, tilesOf } from './page-today-energy.js';
import { powerStatus } from './page-today-model.js';
import { html, surfaceOf } from './picture.js';

// How many panels are listed at once. On a phone the house comes below them
// and has to stay within reach.
const FEW = { small: 2, wide: 4 };
// How long it stays there what came of a button, in milliseconds.
const TOLD = 3 * 60_000;
// Older than this, what flowed is not what flows now.
const STALE = 15 * 60_000;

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
    this.now = html('div');
    this.tiles = html('div', { className: 'tiles', hidden: true });
    // What comes before the house, and what after it.
    this.before = [this.verdict, this.needs];
    this.side = html('div', { className: 'side' }, this.now, this.day);
    this.root = html('div', { className: 'today' }, this.side, this.tiles);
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
    const answer = this.page.energyToday;
    const fresh = Boolean(answer) && Date.now() - this.page.energyAt < STALE && !lost;
    this.fillVerdict(verdictOf(review, values, {
      info, failed, shading, settled, missing: settled && !day, offline: lost && clock(lost),
      power: fresh ? powerStatus(answer) : null,
    }));
    this.fillLooks(settled ? review.looks : []);
    // A panel that left the list is not lit any more.
    for (const [by, keys] of Object.entries(this.pointed)) this.pointed[by] = keys.filter((key) => this.listed.has(key));
    this.light();
    this.fillNow(fresh && hasEnergy(answer.set) ? answer : null);
    this.fillTiles(answer && hasEnergy(answer.set) ? answer : null);
    this.fillDay();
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

  fillNow(answer) {
    const drawn = answer && nowBox(this.page, answer);
    keep(this.now, drawn?.data ?? null, () => (drawn ? [drawn.draw()] : []));
  }

  fillTiles(answer) {
    const tiles = answer ? tilesOf(this.page, answer) : [];
    this.tiles.hidden = !tiles.length;
    keep(this.tiles, tiles, () => tiles.map((tile) => tileLink(this.page, tile)));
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
    const left = this.page.leftOver?.() ?? null;
    keep(this.looks, [items, shown.length, hint, admin, joked, left], () => {
      this.listed = new Map();
      return !items.length && !left ? [] : [box(words('looks'),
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
      left ? this.leftRow(left) : null,
      hint ? html('p', { className: 'small muted later', textContent: words('acceptLater') }) : null,
    )];
    });
  }

  /** What will be left over tomorrow, and what that brings. */
  leftRow({ wh, from, sold, used, variable }) {
    const { words, number, clock } = this.page;
    const money = (value) => moneyOf(this.page, this.page.energyToday.currency, value);
    const title = words('leftOver', { time: clock(from), value: `${number(Math.round(wh / 1000))}\u00a0kWh` });
    const text = [
      variable && (sold !== null || used !== null) ? words('leftAtPrices') : null,
      sold === null ? null : words('leftSold', { value: money(sold) }),
      used === null ? null : words('leftUsed', { value: money(used) }),
      // Not where selling pays as much as using it saves.
      sold === null || used === null || used > sold ? words('leftUse') : null,
    ].filter(Boolean).join(' ');
    return html('div', { className: 'row look left' }, mark('notice'), lines(title, text),
      html('div', { className: 'buttons' }, button({
        text: words('done'), label: words('doneLeftOver'), focus: 'done-left', run: () => this.done(),
      })));
  }

  /** Away until tomorrow, say so, and go on. */
  done() {
    this.page.setDone();
    this.note.replaceChildren(...outcome({ ok: true, text: this.page.words('doneUntil') }));
    this.until = Date.now() + TOLD;
    this.page.update();
    this.note.focus({ preventScroll: true });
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
}
