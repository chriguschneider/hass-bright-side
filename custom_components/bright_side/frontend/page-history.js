// The area of the setup that fetches older days (ADR-0014). While it is open the
// page asks every few seconds how far the fetch is, and not otherwise.
//
// Old weather forecasts send the rounded location to Open-Meteo, so nothing is
// asked for before the question about that was answered with yes. The answer
// is not kept: every run asks again.

import { within } from './day.js';
import { reasonOf } from './changes.js';
import { languageOf } from './format.js';
import { mark } from './icons.js';
import { dateIn } from './page-day.js';
import { button, failure, keep, lines, shapes } from './page-parts.js';
import { html } from './picture.js';

// Between two questions about a fetch.
const EVERY = 4_000;
const DAY = 86_400_000;
// The days the integration reads by itself (RECENT in history.py).
const RECENT = 35;
// What the command says about a run that failed, as keys of texts.
const ERRORS = { offline: 'historyOffline', limit: 'historyLimit', not_covered: 'historyNotCovered', unknown: 'historyUnknown' };

/**
 * The names of the panels without statistics. The history names them by an
 * identity of its own, so the recorder is asked which sensors it has.
 */
export async function silentPanels({ hass, insight }, missing) {
  if (!missing?.length) return [];
  try {
    const listed = await within(hass.callWS({ type: 'recorder/list_statistic_ids', statistic_type: 'mean' }));
    const there = new Set(listed.map((s) => s.statistic_id));
    return (insight?.cells ?? []).filter((c) => c.power && !there.has(c.power))
      .map((c) => (c.label ? `${c.surface.name} ${c.label}` : c.surface.name));
  } catch (error) {
    console.warn('bright-side-page: no list of statistics', error);
    return [];
  }
}

export class HistoryArea {
  // The oldest stored day; undefined until it is known.
  first = undefined;
  missing = 0;
  silent = [];
  // Whether the fetch has house, grid or battery left to add to older days.
  energyLeft = false;
  // How far the fetch is, and whether there are statistics to read.
  state = null;
  statistics = null;
  // Why the last question, or the last order, brought nothing.
  failed = null;
  refused = null;
  // Whether this window chose old forecasts for the last run, and asked to stop it.
  chose = null;
  stopping = false;
  // Whether the area is open, and whether all days have to be read again.
  watching = false;
  stale = true;
  turn = 0;
  timer = null;
  // Whether the question for the list and the steps was answered, well or not.
  peekedOnce = false;
  ran = false;
  peeked = null;

  constructor(page) {
    this.page = page;
    this.there = html('p', { className: 'there' });
    this.progress = html('div', { attributes: { role: 'status' } });
    this.left = html('p', { className: 'small' });
    this.without = html('p', { className: 'small muted' });
    this.learns = html('p', { className: 'small muted' });
    this.actions = html('div', { className: 'buttons' });
    this.hint = html('p', { className: 'small muted' });
    this.unread = html('div');
    this.root = html('section', { className: 'box history' },
      html('p', { className: 'muted', textContent: page.words('historyText') }),
      this.unread, this.there, this.progress, this.left, this.without, this.learns, this.actions, this.hint);
  }

  /** The area is open: keep asking. */
  update() {
    if (this.round !== this.page.round) {
      this.round = this.page.round;
      this.stale = true;
    }
    if (!this.watching) {
      this.watching = true;
      this.ask();
    }
    this.show();
  }

  /** The area is not to be seen any more. */
  leave() {
    if (!this.watching) return;
    this.watching = false;
    this.turn++;
    clearTimeout(this.timer);
    this.stale = true;
    // What the other tabs have read is getting old while the fetch runs.
    if (this.state?.running) this.page.round++;
  }

  query(period = {}) {
    const { hass, plantId } = this.page;
    return within(hass.callWS({ type: 'bright_side/history', ...period, ...(plantId ? { entry_id: plantId } : {}) }));
  }

  /** Once for the list of the setup, and after everything was read anew. */
  async peek() {
    if (this.peeked === this.page.round) return;
    this.peeked = this.page.round;
    try {
      const { first = null, fetch, energy_to_fetch: toFetch } = await this.query();
      const ran = Boolean(fetch?.running || fetch?.finished);
      const energyLeft = Boolean(toFetch);
      if (this.peekedOnce && first === this.first && ran === this.ran && energyLeft === this.energyLeft) return;
      [this.first, this.ran, this.energyLeft, this.peekedOnce] = [first, ran, energyLeft, true];
    } catch (error) {
      console.warn('bright-side-page: no history', error);
      // Not knowing is an answer too: whoever waits for it goes on.
      if (this.peekedOnce) return;
      this.peekedOnce = true;
    }
    this.page.update();
  }

  /**
   * Whether somebody fetched the past. The last days are read without being
   * asked for, so only older ones say so, or a run that is there to see.
   */
  get fetched() {
    if (this.state?.running || this.state?.finished || this.ran) return true;
    if (!this.first) return false;
    const today = Date.parse(dateIn(Date.now(), this.page.hass.config?.time_zone));
    return (today - Date.parse(this.first)) / DAY > RECENT;
  }

  async ask() {
    clearTimeout(this.timer);
    const turn = ++this.turn;
    const all = this.stale;
    this.stale = false;
    try {
      const yesterday = Date.parse(dateIn(Date.now(), this.page.hass.config?.time_zone)) - DAY;
      const date = (time) => new Date(time).toISOString().slice(0, 10);
      // All that can be stored: this year and the two before.
      const answer = await this.query(all
        ? { start: `${Number(date(yesterday + DAY).slice(0, 4)) - 2}-01-01`, end: date(yesterday) } : {});
      const silent = all ? await silentPanels(this.page, answer.statistics?.missing) : this.silent;
      if (turn !== this.turn) return;
      if (all) {
        this.first = answer.first ?? null;
        this.missing = (answer.days ?? []).filter((d) => this.first && d.day >= this.first && d.measured === null).length;
        this.silent = silent;
      }
      this.statistics = answer.statistics ?? null;
      this.energyLeft = Boolean(answer.energy_to_fetch);
      this.failed = null;
      this.take(answer.fetch);
    } catch (error) {
      if (turn !== this.turn) return;
      console.warn('bright-side-page: no history', error);
      this.stale ||= all;
      this.failed = reasonOf(error, this.page.words);
    }
    this.show();
    this.timer = setTimeout(() => this.ask(), this.stale && !this.failed ? 0 : EVERY);
  }

  /** What is known about the fetch now. */
  take(state) {
    if (!state) return;
    const before = this.state;
    this.state = state;
    if (!state.running) this.stopping = false;
    // A month more has new days.
    if (before && before.done !== state.done) this.stale = true;
    if (before?.running && !state.running) {
      this.stale = true;
      // Yield and Forecast read the new days without loading the page anew.
      this.page.refresh();
    }
  }

  async order(message) {
    const { hass, plant, words } = this.page;
    this.refused = null;
    try {
      const state = await hass.callWS({ type: 'bright_side/history/fetch', entry_id: plant.entry_id, ...message });
      // A run that is over before the first question about it was one all the same.
      this.state = { ...state, running: true };
      this.take(state);
    } catch (error) {
      const code = error?.code;
      this.refused = code === 'no_source' ? words('historyNoSource') : code === 'no_recorder' ? words('noStatistics')
        : words('historyRefused', { value: reasonOf(error, words) });
    }
    if (this.watching) this.ask();
    else if (this.state?.running) this.page.round++;
    this.show();
  }

  fetch(forecasts) {
    this.chose = forecasts;
    return this.order({ forecasts });
  }

  stop() {
    this.stopping = true;
    this.show();
    return this.order({ stop: true });
  }

  // --- Drawing -------------------------------------------------------------

  /** A date or a month written out. */
  format(value, options) {
    return new Intl.DateTimeFormat(languageOf(this.page.hass), { ...options, timeZone: 'UTC' }).format(Date.parse(value));
  }

  day(date) {
    return this.format(`${date}T12:00:00Z`, { day: 'numeric', month: 'long', year: 'numeric' });
  }

  /** What is there, in one line; empty as long as it is not known. */
  get since() {
    const { words } = this.page;
    if (this.first === undefined) return '';
    return this.first === null ? words('historyNothing') : words('historySince', { date: this.day(this.first) });
  }

  show() {
    const { words, info } = this.page;
    const { state, statistics } = this;
    const known = Boolean(state);
    keep(this.unread, [this.failed, known], () => [
      this.failed ? failure(words, { what: words('historyUnread'), why: this.failed, retry: () => this.ask() })
        : known ? null : shapes(words, ['60%', '20px'], ['100%', '44px']),
    ]);
    const there = !known ? '' : this.first === null ? words('historyNothing')
      : words(['historyFromNone', 'historyFromOne', 'historyFrom'][Math.min(this.missing, 2)], { date: this.day(this.first), count: this.missing });
    if (this.there.textContent !== there) this.there.textContent = there;
    this.there.hidden = !there;

    const recorder = statistics?.available !== false;
    const running = Boolean(state?.running);
    const error = !running && state?.error ? (ERRORS[state.error] ?? ERRORS.unknown) : null;
    const over = !running && !error && state?.finished;
    const stopped = !running && !error && !over && state?.of > 0;
    const month = state?.month ? this.format(`${state.month}-15`, { month: 'long', year: 'numeric' }) : null;
    const status = (kind, title, ...said) => html('div', { className: `status ${kind}`.trim() },
      kind ? mark(kind) : null, lines(title, said.filter(Boolean).join(' ')));
    keep(this.progress, [running, this.stopping, month, state?.done, state?.of, error, over, stopped, recorder], () => [
      running ? status('', month ? words('historyAt', { month }) : words('historyStarting'),
        state.of ? words('historyCount', { done: state.done, of: state.of }) : null,
        words(this.stopping ? 'historyStopping' : 'historyGoesOn')) : null,
      error ? status('problem', words(error), words(`${error}Why`), words('historyKept')) : null,
      over ? status('ok', words('historyDone'), words('historyDoneText')) : null,
      stopped ? status('notice', words('historyStopped'), words('historyKept')) : null,
      recorder ? null : status('notice', words('historyNoRecorder'), words('noStatistics')),
    ]);

    const left = known && recorder && !running && this.energyLeft ? words('historyEnergyLeft') : '';
    if (this.left.textContent !== left) this.left.textContent = left;
    this.left.hidden = !left;

    const silent = recorder && this.silent.length
      ? words('noStatisticsOf', { panels: new Intl.ListFormat(languageOf(this.page.hass)).format(this.silent) }) : '';
    if (this.without.textContent !== silent) this.without.textContent = silent;
    this.without.hidden = !silent;

    // Without an answer about the plant nobody knows whether a source is chosen.
    const source = Boolean(info?.forecast);
    const idle = known && recorder && !running;
    this.learns.textContent = words('historyLearns');
    this.learns.hidden = !idle;
    this.actions.hidden = !known || !recorder;
    keep(this.actions, [known, recorder, running, this.stopping, source, error, this.chose], () => {
      if (!known || !recorder) return [];
      if (running) {
        const stop = button({ text: words('historyStop'), focus: 'fetch', run: () => this.stop() });
        if (this.stopping) stop.setAttribute('aria-disabled', 'true');
        return [stop];
      }
      // Going on with old forecasts is a run of its own, and asks like one.
      const forecasts = source && !(error && this.chose === false);
      const all = forecasts ? button({
        text: words(error ? 'historyGoOn' : 'historyFetchAll'), className: 'main', focus: 'fetch',
        sure: { question: words('historyAsk'), text: words('historyAskText'), no: words('historyNo'), yes: words('historyYes'), harmless: true },
        run: () => this.fetch(true),
      }) : null;
      const own = button({
        text: words(error && !forecasts ? 'historyGoOn' : 'historyFetchOwn'), className: forecasts ? '' : 'main',
        focus: forecasts ? 'own' : 'fetch', run: () => this.fetch(false),
      });
      return [all, own];
    });

    const hint = this.refused ?? (idle && info && !source ? words('historyNoSource') : '');
    if (this.hint.textContent !== hint) this.hint.textContent = hint;
    this.hint.hidden = !hint;
  }
}
