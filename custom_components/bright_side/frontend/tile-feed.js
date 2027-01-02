// One set of questions for all tile cards of a window that show the same plant:
// each is asked once however many cards there are, at most once a minute, and
// not at all while the window is hidden or no card is on it.

import { follow, PLANT_CHANGED } from './changes.js';
import { ask, sharedDay, shortOf, staleDays, within } from './day.js';
import { cellsOf, sensorsOf } from './values.js';

const MINUTE = 60_000;
// How long an answer is good for. What flows changes; the rest hardly does.
const PERIODS = { layout: 5 * MINUTE, energy: MINUTE, page: 5 * MINUTE, forecast: 5 * MINUTE, day: 5 * MINUTE, evening: 60 * MINUTE };

const dateOf = (hass) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: hass.config?.time_zone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(Date.now());

const hidden = () => Boolean(globalThis.document?.hidden);

export class Feed {
  cards = new Set();
  // The last good answer by what was asked, what went wrong the last time, and
  // when it was asked.
  data = {};
  errors = {};
  at = {};
  pending = {};

  constructor(plantId) {
    this.plantId = plantId;
  }

  join(card) {
    if (!this.cards.size) {
      globalThis.document?.addEventListener?.('visibilitychange', this.look);
      globalThis.window?.addEventListener(PLANT_CHANGED, this.reread);
    }
    this.cards.add(card);
    follow(this.hass);
    // The other cards of the dashboard join in the same breath.
    queueMicrotask(() => this.tick());
  }

  leave(card) {
    this.cards.delete(card);
    if (this.cards.size) return;
    clearTimeout(this.timer);
    globalThis.document?.removeEventListener?.('visibilitychange', this.look);
    globalThis.window?.removeEventListener(PLANT_CHANGED, this.reread);
  }

  look = () => {
    if (hidden()) clearTimeout(this.timer);
    else this.tick();
  };

  /** Somebody changed the plant, or the connection is back: all of it may be old. */
  reread = () => {
    staleDays();
    this.at = {};
    return this.tick();
  };

  /** What the cards that are there need, besides the plant. */
  wanted() {
    return [...new Set([...this.cards].flatMap((card) => card.reads))];
  }

  async tick() {
    if (!this.cards.size || hidden()) return;
    // What is about today is asked at once when another day has begun.
    const today = dateOf(this.hass);
    if (this.date !== today) {
      this.date = today;
      for (const what of ['energy', 'day', 'evening']) delete this.at[what];
    }
    await this.read('layout');
    // Without a plant there is nothing to ask about.
    if (this.data.layout && this.cards.size && !hidden()) await Promise.all(this.wanted().map((what) => this.read(what)));
    // Also without a new answer time has gone by: the line of now, the age of a value.
    for (const card of this.cards) card.fed();
    this.schedule();
  }

  schedule() {
    clearTimeout(this.timer);
    if (!this.cards.size || hidden()) return;
    const now = Date.now();
    const due = ['layout', ...(this.data.layout ? this.wanted() : [])].map((what) => (this.at[what] ?? 0) + PERIODS[what] - now);
    this.timer = setTimeout(() => this.tick(), Math.max(1000, Math.min(MINUTE, ...due)));
  }

  read(what) {
    if (this.pending[what]) return this.pending[what];
    const now = Date.now();
    if (this.at[what] !== undefined && now - this.at[what] < PERIODS[what]) return null;
    this.at[what] = now;
    this.pending[what] = (async () => {
      try {
        this.data[what] = await this.question(what);
        this.errors[what] = null;
      } catch (error) {
        this.errors[what] = error;
        // Asked again after a minute, not only when it would be due.
        if (this.at[what] === now) this.at[what] = now - PERIODS[what] + MINUTE;
      }
      delete this.pending[what];
      // Marked as old while the answer was on its way.
      if (this.at[what] === undefined) queueMicrotask(() => this.tick());
      for (const card of this.cards) card.fed();
    })();
    return this.pending[what];
  }

  async question(what) {
    const { hass, plantId } = this;
    if (what === 'energy') {
      const day = dateOf(hass);
      const answer = await within(ask(hass, 'energy', plantId));
      return { answer, day, time: Date.now() };
    }
    if (what === 'forecast') return this.data.layout.forecast?.today ? within(ask(hass, 'forecast', plantId)) : null;
    if (what === 'day') {
      const sensors = sensorsOf(this.data.layout, cellsOf(this.data.layout));
      const day = await sharedDay(hass, sensors);
      // Right after a start of Home Assistant there is nothing yet.
      if (shortOf(day, [...sensors.power, ...sensors.irradiance]).empty) this.at.day -= PERIODS.day - MINUTE;
      return day;
    }
    if (what === 'evening') {
      const day = dateOf(hass);
      const answer = await within(hass.callWS({
        type: 'bright_side/history', start: day, end: day, ...(plantId ? { entry_id: plantId } : {}),
      }));
      return { day, hours: answer?.hours?.forecast ?? null };
    }
    return within(ask(hass, what, plantId));
  }
}

const feeds = new WeakMap();

/** The one feed of a plant, for all cards that share a connection. */
export function feedFor(hass, plantId = null) {
  const owner = hass.connection ?? globalThis;
  if (!feeds.has(owner)) feeds.set(owner, new Map());
  const plants = feeds.get(owner);
  if (!plants.has(plantId)) plants.set(plantId, new Feed(plantId));
  const feed = plants.get(plantId);
  feed.hass = hass;
  return feed;
}
