// "Needs you" and the house beside it: the numbers, the corner in the evening
// and the light that a row and its panel share. The card on a dashboard has
// none of it.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BrightSideCard } from '../custom_components/bright_side/frontend/bright-side-card.js';
import { layoutOf } from '../custom_components/bright_side/frontend/layout.js';
import { pageTextFor } from '../custom_components/bright_side/frontend/page-text.js';
import { PAGE_STYLE } from '../custom_components/bright_side/frontend/page-style.js';
import { TodayTab } from '../custom_components/bright_side/frontend/page-today.js';
import { cellKey, Picture, PICTURE_STYLE } from '../custom_components/bright_side/frontend/picture.js';
import { textFor } from '../custom_components/bright_side/frontend/text.js';
import { cellsOf } from '../custom_components/bright_side/frontend/values.js';
import { BARN, EAST_WEST, FLAT, GABLE, HIP, STRINGS } from './card_plants.js';
import { fakeDom, FakeElement } from './fake_dom.js';

beforeEach(() => fakeDom(vi));
afterEach(() => vi.unstubAllGlobals());

const all = (element, name) => [element, ...element.children.flatMap((c) => (c instanceof FakeElement ? all(c, name) : []))]
  .filter((e) => (e.attributes.class ?? '').split(' ').includes(name));

const LONG = {
  surfaces: [
    { ...GABLE.surfaces[0], name: 'A very long name of a roof above the old workshop' },
    { ...GABLE.surfaces[1], name: 'Northwards facing side', panels: [{ label: '12.14', power: 'sensor.a' }] },
    { ...STRINGS.surfaces[1], name: 'WWWWWWWWWWWWWWWW' },
  ],
  facades: GABLE.facades,
};

describe.each([
  ['several strings', GABLE], ['one string', EAST_WEST], ['surfaces without panels', STRINGS], ['a hip roof', HIP],
  ['a flat roof', FLAT], ['the largest plant', BARN], ['the smallest plant', { surfaces: [FLAT.surfaces[0]], facades: [] }],
  ['long names', LONG],
])('the house of the page with %s', (_, plant) => {
  const layout = layoutOf(plant, {}, { latitude: 51.5, numbered: true });
  const picture = () => new Picture(layout, textFor('en'), { ids: true, largest: 1.8 });

  it('names every surface and numbers every panel', () => {
    const { root } = picture();
    expect(all(root, 'title')).toHaveLength(plant.surfaces.length);
    const labels = plant.surfaces.flatMap((s) => s.panels.map((p) => p.label));
    expect(all(root, 'id').map((e) => e.textContent)).toEqual(labels);
  });

  it('overlaps nothing, drawn large or as on a phone', () => {
    const apart = (a, b) => a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y;
    layout.blocks.forEach((a, i) => layout.blocks.slice(i + 1).forEach((b) => expect(apart(a, b)).toBe(true)));
    const drawn = picture();
    drawn.root.style.setProperty = (name, value) => (drawn.root.style[name] = value);
    for (const width of [1200, 390 - 110, 360 - 110]) {
      drawn.fit(width);
      const size = (name) => Number.parseFloat(drawn.root.style[name]);
      for (const block of layout.blocks) {
        // The name stands in the line above the panels, not wider than the block.
        const title = all(drawn.blocks.get(block.surface.id), 'title')[0];
        expect(title.textContent.length * 0.56 * size('--title-size')).toBeLessThanOrEqual(block.w);
        expect(Math.min(...block.cells.map((c) => c.y))).toBeGreaterThanOrEqual(12.5 + 0.25 * size('--title-size'));
        expect(12.5 - 0.72 * size('--title-size')).toBeGreaterThanOrEqual(0);
        for (const cell of block.cells.filter((c) => c.label)) {
          const element = drawn.cells.get(cellKey(block.surface.id, cell.label)).element;
          const id = all(element, 'id')[0];
          const value = all(element, 'value')[0];
          expect(id.textContent.length * 0.56 * size('--id-size')).toBeLessThanOrEqual(cell.w);
          // Number below the corner (9 units high) and above the value.
          expect(id.attributes.y - 0.72 * size('--id-size')).toBeGreaterThanOrEqual(cell.y + 9);
          expect(value.attributes.y - 0.72 * Math.max(14, size('--value-size'))).toBeGreaterThanOrEqual(Number(id.attributes.y));
        }
      }
    }
  });
});

it('cuts a name of wide letters until it fits', () => {
  const picture = new Picture(layoutOf(LONG, {}, { numbered: true }), textFor('en'), { ids: true });
  picture.root.style.setProperty = () => {};
  const { element, room } = picture.titles[2];
  element.getComputedTextLength = () => element.textContent.length * 14;
  picture.fit(1200);
  expect(element.textContent).toMatch(/^W+…$/);
  expect(element.getComputedTextLength()).toBeLessThanOrEqual(room);
});

const HOUR = 3_600_000;
const START = Date.UTC(2026, 5, 15);
const cells = cellsOf(GABLE);
const [weak, silent] = cells;

/** What the card draws, its values given: { text, state, label } by cell key. */
function drawn({ onPage = true, hour = 23, listed = [weak.key, silent.key], language = 'en' } = {}) {
  vi.useFakeTimers({ now: START + hour * HOUR });
  const card = new BrightSideCard();
  Object.assign(card, { onPage, _config: {}, _words: textFor(language), _hass: { states: {}, config: { latitude: 51.5, longitude: 0, time_zone: 'UTC' } } });
  card._take(GABLE);
  let seen;
  card._parts = { picture: { root: { classList: { toggle: vi.fn() } }, setCells: (values) => (seen = values), setBar: vi.fn() } };
  card.setWeak(listed);
  const over = hour > 20;
  const values = new Map(cells.map((c) => [c.key, c === silent ? null : 2]));
  card._renderHouse({ time: Date.now(), up: !over, over, watts: values, kwh: values, direct: new Map() });
  vi.useRealTimers();
  return seen;
}

describe('the corner in the evening', () => {
  it.each(['en', 'de'])('is on the panels the list names, and said in %s', (language) => {
    const house = drawn({ language });
    expect([...house].filter(([, c]) => c.state === 'weak').map(([key]) => key)).toEqual([weak.key]);
    expect(house.get(weak.key).label).toContain(textFor(language)('weakToday'));
  });

  it('leaves a panel that reports nothing its own sign', () => {
    const house = drawn();
    expect(house.get(silent.key).state).toBe('unknown');
    expect(house.get(silent.key).label).not.toContain(textFor('en')('weakToday'));
  });

  it('is not on a dashboard', () => {
    const house = drawn({ onPage: false });
    expect([...house.values()].filter((c) => c.state === 'weak')).toEqual([]);
    expect(house.get(weak.key).label).not.toContain(textFor('en')('weakToday'));
  });

  it('draws the house again when the list changes while there is one', () => {
    const card = new BrightSideCard();
    Object.assign(card, { _drawn: 'plant', _renderHouse: vi.fn(), _values: vi.fn() });
    card.setWeak([weak.key]);
    card.setWeak([weak.key]);
    card.setWeak([]);
    expect(card._renderHouse).toHaveBeenCalledTimes(2);
  });
});

describe('the card on a dashboard', () => {
  it('has neither numbers nor names, and the panels their size', () => {
    const layout = layoutOf(GABLE, {}, { latitude: 51.5 });
    const { root } = new Picture(layout, textFor('en'));
    expect([...all(root, 'id'), ...all(root, 'title'), ...all(root, 'name')]).toEqual([]);
    expect(layout.blocks[0].cells[0]).toMatchObject({ w: 42, h: 34 });
  });

  it('is what it builds unless it is on the page', () => {
    const source = BrightSideCard.prototype._build.toString();
    expect(source).toContain('numbered: this.onPage');
    expect(source).toContain('ids: this.onPage');
    expect(source).toMatch(/if \(this\.onPage\) \{\s*this\._pointing/);
  });
});

it('keeps what somebody moved in place, by rows of numbered panels', () => {
  const moved = { surfaces: { 'North roof': { move: [0, -1] } } };
  const top = (config, numbered) => layoutOf(GABLE, config, { latitude: 51.5, numbered }).blocks[1].y;
  expect(top({}, false) - top(moved, false)).toBe(37);
  expect(top({}, true) - top(moved, true)).toBe(47);
});

const mouse = (type) => Object.assign(new Event(type), { pointerType: 'mouse' });
const finger = (type) => Object.assign(new Event(type), { pointerType: 'touch' });

function today() {
  const card = { highlight: vi.fn(), mayAccept: () => false, openCell: vi.fn(), question: () => null };
  const page = { words: pageTextFor('en'), number: String, clock: String, admin: false, small: false, quips: false, card };
  const tab = new TodayTab(page);
  tab.fillLooks([weak, cells[2]].map((cell) => ({ cell, now: true, time: 0, own: 1, best: { value: 9, cell } })));
  const rows = [...tab.listed.values()];
  const lit = () => [card.highlight.mock.lastCall?.[0] ?? null, rows.map((r) => r.classList.contains('spot'))];
  return { tab, card, rows, lit };
}

describe('a row and its panel', () => {
  it('light up under the mouse, and not for a finger that only passes', () => {
    const { rows, lit } = today();
    rows[0].dispatchEvent(finger('pointerenter'));
    expect(lit()).toEqual([null, [false, false]]);
    rows[1].dispatchEvent(mouse('pointerenter'));
    expect(lit()).toEqual([cells[2].key, [false, true]]);
    rows[1].dispatchEvent(mouse('pointerleave'));
    expect(lit()).toEqual([null, [false, false]]);
  });

  it('light up with the focus of the keyboard', () => {
    const { rows, lit } = today();
    rows[0].dispatchEvent(new Event('focusin'));
    expect(lit()).toEqual([weak.key, [true, false]]);
    rows[0].dispatchEvent(new Event('focusout'));
    expect(lit()).toEqual([null, [false, false]]);
  });

  it('light up with a tap, which a second one ends, and the panel is brought into view', () => {
    const { rows, card, lit } = today();
    const tap = (row) => {
      row.dispatchEvent(finger('pointerdown'));
      row.click();
    };
    tap(rows[0]);
    expect(lit()).toEqual([weak.key, [true, false]]);
    expect(card.highlight).toHaveBeenLastCalledWith(weak.key, { reveal: true });
    tap(rows[0]);
    expect(lit()).toEqual([null, [false, false]]);
    // The mouse is on a row before it clicks: hovering did it already.
    rows[0].dispatchEvent(mouse('pointerdown'));
    rows[0].click();
    expect(lit()).toEqual([null, [false, false]]);
  });

  it('light up when the card says a panel is pointed at, if it has a row', () => {
    const { tab, lit } = today();
    tab.point({ by: 'hover', key: cells[2].key });
    expect(lit()).toEqual([cells[2].key, [false, true]]);
    tab.point({ by: 'hover', key: cells[5].key });
    expect(lit()).toEqual([null, [false, false]]);
  });

  it('are let go when somebody leaves the tab', () => {
    const { tab, lit } = today();
    tab.point({ by: 'focus', key: weak.key });
    tab.leave();
    expect(lit()).toEqual([null, [false, false]]);
  });

  it('do not need a card of this version', () => {
    const { tab, card } = today();
    delete card.highlight;
    expect(() => tab.point({ by: 'hover', key: weak.key })).not.toThrow();
  });
});

describe('the lit panel', () => {
  const layout = layoutOf(GABLE, {}, { latitude: 51.5, numbered: true });

  it('is set apart by more than a colour: the others step back and it has a rim', () => {
    const picture = new Picture(layout, textFor('en'), { ids: true });
    picture.lightUp(weak.key);
    expect(picture.root.classList.contains('spotting')).toBe(true);
    expect([...picture.cells].filter(([, c]) => c.element.classList.contains('spot')).map(([key]) => key)).toEqual([weak.key]);
    picture.lightUp(null);
    expect(picture.root.classList.contains('spotting')).toBe(false);
    expect(PICTURE_STYLE).toMatch(/spotting .cell:not\(\.spot\) \{ opacity/);
    expect(PICTURE_STYLE).toMatch(/\.cell\.spot \.panel \{ stroke: .*stroke-width: 3/);
    expect(PAGE_STYLE).toMatch(/\.look\.spot \{[^}]*box-shadow: inset/);
  });

  it.each([[false, 'smooth'], [true, 'auto']])('is scrolled to, gently unless no movement is wanted (%s)', (still, behavior) => {
    vi.stubGlobal('matchMedia', () => ({ matches: still }));
    const card = new BrightSideCard();
    const element = { scrollIntoView: vi.fn() };
    Object.assign(card, { _drawn: 'plant', _parts: { picture: { lightUp: vi.fn(), cells: new Map([[weak.key, { element }]]) } } });
    card.highlight(weak.key);
    expect(element.scrollIntoView).not.toHaveBeenCalled();
    card.highlight(weak.key, { reveal: true });
    expect(element.scrollIntoView).toHaveBeenCalledWith({ block: 'nearest', behavior });
  });

  it('is told by the card for a mouse and the keyboard, not after a click', () => {
    const card = new BrightSideCard();
    const said = [];
    card.dispatchEvent = (event) => said.push(event.detail);
    const root = new FakeElement('svg');
    card._pointing(root);
    const on = (event, visible) => {
      const cell = { dataset: { cell: weak.key } };
      Object.defineProperty(event, 'target', { value: { closest: () => cell, matches: () => visible } });
      root.dispatchEvent(event);
    };
    on(mouse('pointerover'), true);
    on(finger('pointerover'), true);
    on(new Event('focusin'), false);
    on(new Event('focusin'), true);
    root.dispatchEvent(new Event('focusout'));
    expect(said).toEqual([
      { by: 'hover', key: weak.key }, { by: 'focus', key: weak.key }, { by: 'focus', key: null },
    ]);
  });
});
