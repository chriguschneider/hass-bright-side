// The short references beside states on the page: where each one stands, when
// there is none, and the switch that removes them all (ADR-0002).
import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BrightSideCard } from '../custom_components/bright_side/frontend/bright-side-card.js';
import { BrightSidePage } from '../custom_components/bright_side/frontend/bright-side-page.js';
import { mayQuip } from '../custom_components/bright_side/frontend/page-review.js';
import { SetupTab } from '../custom_components/bright_side/frontend/page-setup.js';
import { ShadeTab } from '../custom_components/bright_side/frontend/page-shade.js';
import { pageTextFor } from '../custom_components/bright_side/frontend/page-text.js';
import { TodayTab } from '../custom_components/bright_side/frontend/page-today.js';
import { BrightSideDialog } from '../custom_components/bright_side/frontend/popup.js';
import { textFor } from '../custom_components/bright_side/frontend/text.js';
import { cellsOf } from '../custom_components/bright_side/frontend/values.js';
import { GABLE } from './card_plants.js';
import { fakeDom, FakeElement } from './fake_dom.js';

const START = Date.UTC(2026, 5, 12, 12);
const cells = cellsOf(GABLE);
const [first, second, third] = cells;

const QUIPS = {
  en: { all: 'We are all individuals', weak: 'Just a flesh wound', shade: 'You know nothing, Jon Snow', dark: 'The dark side', sun: 'I’ll be back', eye: 'The Eye is upon you', north: 'The North remembers' },
  de: { all: 'Wir sind alle Individuen', weak: 'Nur eine Fleischwunde', shade: 'Du weisst nichts, Jon Schnee', dark: 'Die dunkle Seite', sun: 'Ich komme wieder', eye: 'Das Auge sieht dich', north: 'Der Norden vergisst nicht' },
};
const everyQuip = Object.values(QUIPS).flatMap((q) => Object.values(q));
const none = (said) => everyQuip.filter((q) => said.includes(q));
/** The texts of all quips shown in `element`. */
const quipsIn = (element) => [
  ...(element.className === 'quip' && element.textContent ? [element.textContent] : []),
  ...element.children.flatMap((c) => (c instanceof FakeElement ? quipsIn(c) : [])),
];

beforeEach(() => {
  vi.useFakeTimers({ now: START });
  fakeDom(vi);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const today = (language, quips = true) => {
  const words = pageTextFor(language);
  return new TodayTab({
    words, quips, admin: false, small: false, number: String, clock: () => '12:00', go: () => null, hass: { states: {}, config: { time_zone: 'UTC' } },
    card: { mayAccept: () => false }, info: null,
    insight: { settled: true, day: null, cells, sun: null, values: { over: true, tomorrow: null }, plant: { forecast: {} } },
  });
};
const best = { value: 200, cell: second };
const weak = (cell) => ({ cell, now: true, time: START, own: 40, best });
const silent = (cell) => ({ cell, silent: 'now' });

it.each(['page-style.js', 'popup.js'])('%s keeps an expression in one piece when the line breaks', (file) => {
  const source = readFileSync(new URL(`../custom_components/bright_side/frontend/${file}`, import.meta.url), 'utf8');
  expect(source).toMatch(/\.quip \{[^}]*white-space: nowrap;/);
});

describe.each(['en', 'de'])('the expressions in %s', (language) => {
  const words = pageTextFor(language);
  const quip = QUIPS[language];

  it('stand beside the verdict only when all is well', () => {
    const tab = today(language);
    tab.fillVerdict({ state: 'ok', title: ['allWell', { count: 2 }], text: ['nobodyWeak'] });
    const [title] = tab.verdict.children[1].children;
    expect(title.textContent).toBe(words('allWell', { count: 2 }));
    expect(quipsIn(title)).toEqual([quip.all]);
    for (const state of ['notice', 'problem', 'unknown']) {
      tab.fillVerdict({ state, title: ['noValues'], text: ['noValuesText'] });
      expect(quipsIn(tab.verdict)).toEqual([]);
    }
  });

  it('stand once, behind the first weak panel and never behind a silent one', () => {
    const tab = today(language);
    tab.fillLooks([silent(first), weak(third), weak(cells[3]), { cell: cells[4], fault: true }]);
    expect(quipsIn(tab.looks)).toEqual([quip.weak]);
    const rows = tab.looks.children[0].children.filter((c) => c.className === 'row look');
    expect(quipsIn(rows[0])).toEqual([]);
    expect(quipsIn(rows[1])).toEqual([quip.weak]);
    expect(rows[1].said).toContain(words('looksWeak', { panel: `${third.surface.name} ${third.label}` }));
  });

  it.each([['looksWeakThen', { cell: third, now: false, time: START, own: 40, best }], ['looksFault', { cell: third, fault: true }]])(
    'stand behind %s too', (_, look) => {
      const tab = today(language);
      tab.fillLooks([look]);
      expect(quipsIn(tab.looks)).toEqual([quip.weak]);
    });

  it('say that the sun has set, with and without the joke', () => {
    const tab = today(language);
    tab.fillDay();
    expect(tab.day.said).toContain(words('sunHasSet'));
    expect(quipsIn(tab.day)).toEqual([quip.sun]);
    const plain = today(language, false);
    plain.fillDay();
    expect(plain.day.said).toContain(words('sunHasSet'));
    expect(quipsIn(plain.day)).toEqual([]);
  });

  it('stand in the empty shade only once it has been read', () => {
    const page = {
      words, quips: true, admin: false, go: () => null, address: () => '', hass: { config: {} },
      insight: { shading: null, cells: [] }, card: {},
    };
    const tab = new ShadeTab(page);
    tab.update();
    expect(quipsIn(tab.empty)).toEqual([]);
    page.insight = { shading: { panels: [] }, cells: [] };
    tab.update();
    expect(tab.empty.said).toContain(words('shadeEmpty'));
    expect(quipsIn(tab.empty)).toEqual([quip.shade]);
    page.quips = false;
    tab.update();
    expect(quipsIn(tab.empty)).toEqual([]);
  });

  it('are gone everywhere with the switch on', () => {
    const tab = today(language, false);
    tab.fillVerdict({ state: 'ok', title: ['allWell', { count: 2 }], text: ['nobodyWeak'] });
    tab.fillLooks([weak(third)]);
    tab.fillDay();
    expect(none([tab.verdict, tab.looks, tab.day].map((e) => e.said).join(' '))).toEqual([]);
  });
});

/** A card with a learned shade everywhere, and its pop-up of the first panel. */
function cardWith(language, { onPage, quips, watts = 90 }) {
  const blocked = {};
  for (let a = 0; a < 36; a++) for (let e = 0; e < 15; e++) blocked[`${a}/${e}`] = 0.5;
  const card = new BrightSideCard();
  card._take({ ...GABLE, entry_id: 'plant', arrangement: {} });
  Object.assign(card, {
    onPage, _words: textFor(language), _settled: true,
    _shading: { azimuth: 10, elevation: 6, panels: [{ surface: first.surface.id, panel: first.label, blocked }] },
    _hass: { states: {}, user: {}, config: { latitude: 51.5, longitude: 0, time_zone: 'UTC' }, locale: { language } },
  });
  card.setQuips(quips);
  const values = new Map(cells.map((c) => [c.key, 200]));
  values.set(first.key, watts);
  return card._cellModel(card._cells[0], { over: false, watts: values, kwh: new Map(), time: START });
}

const popUp = (model) => {
  const dialog = new BrightSideDialog();
  const part = () => new FakeElement('div');
  dialog._params = { words: textFor('en') };
  dialog._parts = { title: part(), chart: { root: part() }, wait: part(), rows: part(), note: part(), buttons: part() };
  dialog.update({ ...model, chart: null });
  return dialog._parts.rows;
};

describe.each(['en', 'de'])('the pop-up of a panel in %s', (language) => {
  const shade = textFor(language)('shadeKnown', { value: 50 });

  it('has the expression beside a known shade when it was opened from the page', () => {
    const rows = popUp(cardWith(language, { onPage: true, quips: true }));
    expect(rows.said).toContain(shade);
    expect(quipsIn(rows)).toEqual([QUIPS[language].dark]);
  });

  it.each([
    ['on a dashboard', { onPage: false, quips: true }],
    ['with the switch on', { onPage: true, quips: false }],
    ['of a silent panel', { onPage: true, quips: true, watts: null }],
  ])('has none %s', (_, options) => {
    const rows = popUp(cardWith(language, options));
    expect(quipsIn(rows)).toEqual([]);
    expect(none(rows.said)).toEqual([]);
  });
});

describe('when there is no expression at all', () => {
  const up = { up: true, over: false };
  const fine = { total: 2, compared: 2, good: 2, mute: false, looks: [] };
  const info = { no_humour: false };

  it.each([
    ['before it is known how the switch stands', undefined, fine, { settled: true }],
    ['with the switch on', { no_humour: true }, fine, { settled: true }],
    ['while the values are read', info, fine, { settled: false }],
    ['when the values of today are missing', info, fine, { settled: true, missing: true }],
    ['out of reach of Home Assistant', info, fine, { settled: true, offline: START }],
    ['when no sensor reports', info, { ...fine, mute: true }, { settled: true }],
  ])('%s', (_, said, review, state) => {
    expect(mayQuip(said, review, up, state)).toBe(false);
  });

  it('is there otherwise, and the page tells its card', () => {
    expect(mayQuip(info, fine, up, { settled: true })).toBe(true);
    const page = new BrightSidePage();
    const card = { insight: { settled: true, day: {}, values: up, plant: {} }, trouble: null, setQuips: vi.fn(), stale: null };
    Object.assign(page, {
      card, tab: 'today', info, words: pageTextFor('en'), notice: new FakeElement('div'), main: new FakeElement('main'),
      place: new FakeElement('div'), content: new FakeElement('div'), before: new FakeElement('div'), classList: { toggle: vi.fn() },
      _hass: { themes: {} }, judge: () => fine, showTabs: vi.fn(),
    });
    page.tabs.set('today', { root: new FakeElement('div'), update: vi.fn() });
    page.update();
    expect(card.setQuips).toHaveBeenLastCalledWith(true);
    page.lost = START;
    page.update();
    expect([page.quips, card.setQuips.mock.lastCall[0]]).toEqual([false, false]);
  });
});

it('leaves page and card without one when the values of today are missing', () => {
  const words = pageTextFor('en');
  const card = new BrightSideCard();
  card._take({ ...GABLE, entry_id: 'plant', arrangement: {}, forecast: {} });
  // Live values with one weak panel, and no day: Home Assistant did not deliver it.
  const states = Object.fromEntries(card._cells.map((c, i) => [c.power, { state: i ? '200' : '40' }]));
  Object.assign(card, {
    _drawn: 'plant', _render: vi.fn(), setWeak: vi.fn(), setListed: vi.fn(), highlight: vi.fn(), _words: textFor('en'), _settled: true,
    _hass: { states, user: {}, config: { latitude: 51.5, longitude: 0, time_zone: 'UTC' }, locale: { language: 'en' } },
  });
  const page = new BrightSidePage();
  Object.assign(page, {
    card, tab: 'today', info: { no_humour: false }, words, clock: () => '12:00', number: String, notice: new FakeElement('div'),
    main: new FakeElement('main'), place: new FakeElement('div'), content: new FakeElement('div'), before: new FakeElement('div'),
    classList: { toggle: vi.fn() }, _hass: card._hass, showTabs: vi.fn(),
  });
  page.update();
  const tab = page.tabs.get('today');
  expect(tab.verdict.said).toContain(words('noAnswer'));
  expect(tab.looks.said).toContain(words('looksWeak', { panel: `${first.surface.name} ${first.label}` }));
  expect([page.quips, card._quips]).toEqual([false, false]);
  expect(quipsIn(tab.looks)).toEqual([]);
});

describe.each(['en', 'de'])('the switch in %s', (language) => {
  const words = pageTextFor(language);

  const setup = (off, save = () => ({ type: 'create_entry' })) => {
    const hass = {
      callApi: vi.fn(async (method, url) => (url.endsWith('/flow') ? { type: 'form', flow_id: 'f', step_id: 'init', data_schema: [] } : save())),
    };
    const page = {
      words, admin: true, hass, info: { no_humour: off }, insight: { plant: { entry_id: 'plant', surfaces: [] } },
      update: () => tab.fillHumour(),
    };
    const tab = new SetupTab(page);
    tab.fillHumour();
    const [row, note] = tab.humour.children;
    const [, art, knob] = row.children;
    const press = async () => {
      knob.click();
      await vi.advanceTimersByTimeAsync(0);
    };
    return { page, tab, hass, art, knob, note, press, state: () => art.attributes['data-state'] };
  };

  it('is last in its box and off from the start', () => {
    const { tab, knob, state } = setup(false);
    expect(tab.about.children.at(-1)).toBe(tab.humour);
    expect(tab.humour.said).toContain(words('noHumour'));
    expect(tab.humour.said).toContain(words('noHumourText'));
    expect([knob.attributes['aria-checked'], state()]).toEqual(['false', 'open']);
    expect(setup(true).state()).toBe('locked');
  });

  it('saves at once, says what happened and laughs before it locks the sheet', async () => {
    const { page, hass, knob, note, press, state } = setup(false);
    await press();
    expect(hass.callApi.mock.calls.at(-1)[2]).toEqual({ no_humour: true });
    expect(page.info.no_humour).toBe(true);
    expect(note.said).toContain(words('jokeLocked'));
    expect([knob.attributes['aria-checked'], state()]).toEqual(['true', 'laughing']);
    await vi.advanceTimersByTimeAsync(800);
    expect(state()).toBe('locked');
    await press();
    expect(note.said).toContain(words('jokeOpen'));
    expect([knob.attributes['aria-checked'], state()]).toEqual(['false', 'open']);
  });

  it('locks without a laugh for somebody who wants no movement', async () => {
    vi.stubGlobal('matchMedia', () => ({ matches: true }));
    const { press, state } = setup(false);
    await press();
    expect(state()).toBe('locked');
  });

  it('goes back and says why when saving fails', async () => {
    const { page, knob, note, press, state } = setup(false, () => {
      throw { body: { message: 'no' } };
    });
    await press();
    expect(note.said).toContain(words('notSaved', { value: '' }).trim());
    expect([knob.attributes['aria-checked'], state(), page.info.no_humour]).toEqual(['false', 'open', false]);
  });

  it('follows a change made elsewhere', () => {
    const { page, tab, knob, state } = setup(false);
    page.info = { no_humour: true };
    tab.fillHumour();
    expect([knob.attributes['aria-checked'], state()]).toEqual(['true', 'locked']);
  });
});
