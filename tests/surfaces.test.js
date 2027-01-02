// The house of Today: one field per surface. What stands in it, where, what the
// bar says, and how it belongs to the list beside it. Whether texts overlap is
// calculated from their sizes and places.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BrightSideCard } from '../custom_components/bright_side/frontend/bright-side-card.js';
import { BrightSidePage } from '../custom_components/bright_side/frontend/bright-side-page.js';
import { surfacesAt } from '../custom_components/bright_side/frontend/outlook.js';
import { pageTextFor } from '../custom_components/bright_side/frontend/page-text.js';
import { TodayTab } from '../custom_components/bright_side/frontend/page-today.js';
import { cellKey } from '../custom_components/bright_side/frontend/picture.js';
import { layoutOfSurfaces, SurfacePicture, widthOf } from '../custom_components/bright_side/frontend/surfaces.js';
import { textFor } from '../custom_components/bright_side/frontend/text.js';
import { cellsOf } from '../custom_components/bright_side/frontend/values.js';
import { BARN, count, EAST_WEST, FLAT, GABLE, HIP, STRINGS } from './card_plants.js';
import { fakeDom, FakeElement } from './fake_dom.js';

const HOUR = 3_600_000;
const START = Date.UTC(2026, 5, 15);
const NOON = START + 12 * HOUR;

beforeEach(() => fakeDom(vi));
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

/** What is expected of `cells` from `from` on: 400 W each for six hours, which is 2.4 kWh. */
const outlook = (cells, { from = NOON, complete = true, watts = 400 } = {}) => ({
  start: from, end: from + 6 * HOUR, length: HOUR / 4, complete, direct: new Map(), watts: new Map(cells.map((c) => [c.key, Array(24).fill(watts)])),
});

describe('the energy of a surface and its bar', () => {
  const cells = cellsOf(EAST_WEST);
  const all = (value) => new Map(cells.map((c) => [c.key, value]));
  const east = (options) => surfacesAt(cells, { today: all(0.6), outlook: outlook(cells), now: NOON, ...options }).get('east_roof');

  it('adds up its panels, and compares with all the day should bring', () => {
    expect(east()).toEqual({ energy: expect.closeTo(3.6), share: expect.closeTo(0.2) });
  });

  it('has no bar without a forecast, or with one that ends before the day', () => {
    expect(east({ outlook: null })).toEqual({ energy: expect.closeTo(3.6), share: null });
    expect(east({ outlook: outlook(cells, { complete: false }) }).share).toBeNull();
    // Of one panel it says nothing: the sum would be too small.
    expect(east({ outlook: outlook(cells.slice(1)) }).share).toBeNull();
    expect(east({ outlook: null, over: true }).share).toBeNull();
  });

  it('is full when nothing is left to come', () => {
    expect(east({ outlook: outlook(cells, { watts: 0 }) }).share).toBe(1);
    expect(east({ now: NOON + 6 * HOUR }).share).toBe(1);
    // After sunset the answer has no times any more.
    expect(east({ outlook: null, over: true, planned: true }).share).toBe(1);
  });

  it('is empty before sunrise, also while the inverters sleep', () => {
    expect(east({ today: all(0), asleep: true })).toEqual({ energy: 0, share: 0 });
    expect(east({ today: all(null), asleep: true })).toEqual({ energy: null, share: 0 });
  });

  it('knows nothing of a surface without values, and does not call it 0', () => {
    expect(east({ today: all(null) })).toEqual({ energy: null, share: null });
    expect(east({ today: all(null), over: true, planned: true })).toEqual({ energy: null, share: null });
    const some = all(0.6).set(cells[0].key, null);
    expect(east({ today: some }).energy).toBeCloseTo(3);
  });

  it('follows the sun that is dragged, back and ahead', () => {
    const back = east({ then: all(0.3), at: NOON - HOUR });
    expect(back).toEqual({ energy: expect.closeTo(1.8), share: expect.closeTo(0.1) });
    const ahead = east({ then: new Map(), at: NOON + 3 * HOUR });
    expect(ahead).toEqual({ energy: expect.closeTo(10.8), share: expect.closeTo(0.6) });
    expect(east({ then: new Map(), at: NOON + 6 * HOUR }).share).toBeCloseTo(1);
  });

  it('takes a surface that is measured as a whole like any other', () => {
    const strings = cellsOf(STRINGS);
    const of = surfacesAt(strings, { today: new Map(strings.map((c) => [c.key, 2.4])), outlook: outlook(strings), now: NOON });
    expect(of.get('south_string')).toEqual({ energy: expect.closeTo(2.4), share: expect.closeTo(0.5) });
  });
});

const one = (name, panels = ['1']) => ({ ...FLAT.surfaces[0], id: name, name, panels: panels.map((label) => ({ label, power: `sensor.${label}` })) });
const many = (surface) => ({ ...surface, panels: count(30).map((label) => ({ label, power: `sensor.${surface.id}_${label}` })) });
const PLANTS = {
  'a gable roof': GABLE, 'two roofs': EAST_WEST, 'a hip roof': HIP, 'surfaces without panels': STRINGS, 'the largest roof': BARN,
  'a single panel': { surfaces: [one('B')], facades: [] },
  'a single panel beside 40': { surfaces: [BARN.surfaces[0], one('Shed')], facades: [] },
  '60 panels': { surfaces: EAST_WEST.surfaces.map(many), facades: GABLE.facades },
  'long names': { surfaces: [
    { ...HIP.surfaces[0], name: 'Südwestliches Hauptdach über der Werkstatt' }, { ...HIP.surfaces[1], name: 'WWWWWWWWWWWWWWWWWWWW' },
    { ...HIP.surfaces[2], name: 'Nebengebäude Gartenseite' }, one('Carportdach an der Nordseite'),
  ], facades: GABLE.facades },
};
// From the morning to a large plant in the evening, and nothing known.
const VALUES = { short: ['0.4', '\u00a0kWh'], long: ['1.234,5', '\u00a0kWh'], unknown: ['–', ''] };

/** The boxes of what is drawn in a field, in units of the drawing, from the attributes of its elements. */
function boxesOf({ element, parts, w, h }) {
  const number = (e, name) => Number(e.attributes[name]);
  const size = (e) => Number.parseFloat(e.style.values['font-size']);
  const written = (e) => {
    const half = (widthOf(String(e.textContent)) * size(e)) / 2;
    return { left: number(e, 'x') - half, right: number(e, 'x') + half, top: number(e, 'y') - 0.8 * size(e), bottom: number(e, 'y') + 0.2 * size(e) };
  };
  const bar = ({ attributes: a }) => ({ left: +a.x, right: +a.x + +a.width, top: +a.y, bottom: +a.y + +a.height });
  const listed = element.classList.contains('listed');
  return {
    w, h,
    ...(parts.name.textContent ? { name: written(parts.name) } : {}),
    value: written(parts.value),
    bar: bar(parts.track), fill: bar(parts.fill),
    ...(listed ? { count: written(parts.count), corner: w - Number(/^M([\d.]+) 0H/.exec(parts.corner.attributes.d)[1]) } : {}),
  };
}

const ROUNDING = 0.02;
const apart = (a, b) => a.right <= b.left + ROUNDING || b.right <= a.left + ROUNDING || a.bottom <= b.top + ROUNDING || b.bottom <= a.top + ROUNDING;

describe.each(Object.entries(PLANTS))('the fields of %s', (_, plant) => {
  const layout = layoutOfSurfaces(plant, {}, { latitude: 51.5 });
  const drawn = (width, [value, unit], of) => {
    const picture = new SurfacePicture(layout, textFor('en'), { href: '/x', follow: () => {}, largest: 1.8 });
    picture.fit(width);
    picture.setFields(new Map(plant.surfaces.map((s) => [s.id, { value, unit, share: 0.01, unknown: !unit, count: of, label: s.name }])));
    return picture;
  };

  it.each([1100, 480, 254, 200])('never have one text over another, or outside, at %i px', (width) => {
    for (const value of Object.values(VALUES)) {
      for (const of of [0, 3, 42]) {
        for (const field of drawn(width, value, of).fields.values()) {
          const { w, h, corner, ...boxes } = boxesOf(field);
          for (const box of Object.values(boxes)) {
            expect(box.left).toBeGreaterThanOrEqual(0);
            expect(box.top).toBeGreaterThanOrEqual(0);
            expect(box.right).toBeLessThanOrEqual(w);
            expect(box.bottom).toBeLessThanOrEqual(h);
          }
          const { name, value: energy, bar, count: number } = boxes;
          const texts = [name, energy, bar].filter(Boolean);
          texts.forEach((a, i) => texts.slice(i + 1).forEach((b) => expect(apart(a, b)).toBe(true)));
          if (!number) continue;
          // The corner is a triangle: in it is what is nearer to both edges than it is long.
          for (const { right, top } of [name, energy].filter(Boolean)) expect(w - right + top).toBeGreaterThanOrEqual(corner - ROUNDING);
          expect(w - number.left + number.bottom - 0.2 * Number.parseFloat(field.parts.count.style.values['font-size'])).toBeLessThanOrEqual(corner);
        }
      }
    }
  });

  it('can be read on a phone, and the energy is never cut', () => {
    for (const { parts } of drawn(254, VALUES.short, 1).fields.values()) {
      const scale = Math.min(1.8, 254 / layout.box.w);
      expect(Number.parseFloat(parts.value.style.values['font-size']) * scale).toBeGreaterThanOrEqual(9);
      expect(parts.value.textContent).toMatch(/^0\.4(\u00a0kWh)?$/);
      expect(parts.name.textContent).not.toBe('');
      expect(Number.parseFloat(parts.name.style.values['font-size']) * scale).toBeGreaterThanOrEqual(8.9);
    }
  });

  it('do not overlap each other', () => {
    layout.blocks.forEach((a, i) => layout.blocks.slice(i + 1).forEach((b) =>
      expect(a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y).toBe(true)));
  });
});

describe('a field', () => {
  const draw = (plant, config) => new SurfacePicture(layoutOfSurfaces(plant, config, { latitude: 51.5 }), textFor('en'), { href: '/x', follow: () => {} });
  const says = (more) => ({ value: '3.6', unit: '\u00a0kWh', share: 0.5, unknown: false, count: 0, label: 'Barn: 3.6\u00a0kWh', ...more });

  it('is measured where it can be: the font is that of a theme', () => {
    const picture = draw(BARN);
    picture.fit(254);
    const [{ parts }] = picture.fields.values();
    const size = (e) => Number.parseFloat(e.style.values['font-size']);
    for (const e of [parts.name, parts.value]) e.getComputedTextLength = () => e.textContent.length * size(e) * 3;
    picture.setFields(new Map([['barn', says()]]));
    const room = layoutOfSurfaces(BARN, {}, { latitude: 51.5 }).blocks[0].w;
    for (const e of [parts.name, parts.value]) expect(e.getComputedTextLength()).toBeLessThanOrEqual(room);
    expect(parts.value.textContent).toBe('3.6\u00a0kWh');
  });

  it('has more room than its one panel, unless somebody moved it close to another one', () => {
    const plant = { surfaces: [GABLE.surfaces[0], one('A'), { ...one('B'), id: 'b' }], facades: [] };
    const width = (config) => layoutOfSurfaces(plant, config, { latitude: 51.5 }).blocks[1].w;
    expect(width({})).toBeGreaterThan(90);
    expect(width({ surfaces: { b: { move: [1.5, -1.6] } } })).toBe(52);
  });

  it('lies above the facades, which would cross its texts where it was moved', () => {
    const { root, blocks, bars } = draw(GABLE);
    const at = (e) => root.children.lastIndexOf(e);
    expect(Math.min(...[...blocks.values()].map(at))).toBeGreaterThan(Math.max(...[...bars.values()].map(at)));
  });

  it('shows a little as more than nothing, and nothing as nothing', () => {
    const picture = draw(BARN);
    picture.fit(254);
    const [{ parts }] = picture.fields.values();
    const width = (share) => {
      picture.setFields(new Map([['barn', says({ share })]]));
      return Number(parts.fill.attributes.width);
    };
    expect(width(0)).toBe(0);
    expect(width(0.0001)).toBeGreaterThan(2);
    expect(width(1)).toBe(Number(parts.track.attributes.width));
  });
});

/** A card with surfaces, at `hour`; every panel delivered 600 W from sunrise on. */
function cardAt(hour, { plant = GABLE, known = () => true, source = true, language = 'en', settled = true, listed = [], day = true } = {}) {
  vi.useFakeTimers({ now: START + hour * HOUR });
  const card = new BrightSideCard();
  const words = textFor(language);
  card._config = {};
  card.onPage = true;
  card._take({ ...plant, entry_id: 'plant', arrangement: {}, forecast: source ? { today: 'sensor.today', remaining_today: 'sensor.rest' } : {} });
  const ids = card._cells.map((c) => c.power);
  const steps = hour * 12;
  const series = Object.fromEntries(card._cells.map((c) => [c.power, Array.from({ length: steps }, (_, i) => (!known(c) ? null : i >= 60 ? 600 : 0))]));
  Object.assign(card, {
    _words: words, _settled: settled, _day: day ? { start: START, end: START + 24 * HOUR, steps, series } : null,
    _hass: { states: Object.fromEntries(ids.map((id) => [id, { state: '600' }])), locale: { language }, config: { latitude: 51.5, longitude: 0, time_zone: 'UTC' } },
    _outlook: source ? outlook(card._cells, { from: START + hour * HOUR }) : null,
  });
  card._surfaces = { href: '/bright-side/solar', follow: vi.fn() };
  const picture = new SurfacePicture(layoutOfSurfaces(card._plant, {}, { latitude: 51.5 }), words, card._surfaces);
  card._parts = { picture };
  card._drawn = 'plant';
  card._sun = card._sunDay(Date.now());
  card.setListed(listed);
  card._renderHouse(card._values());
  const field = (id) => picture.fields.get(id);
  return { card, picture, field, label: (id) => field(id).element.attributes['aria-label'], has: (id, name) => field(id).element.classList.contains(name) };
}

describe('the surfaces on the card of the page', () => {
  it('are links with their name and their energy', () => {
    const { card, picture, field, label } = cardAt(12);
    // Seven hours of 600 W on five panels, and 2.4 kWh of each to come.
    expect(label('south_roof')).toBe('South roof: 21.0\u00a0kWh, 64\u00a0% of what today should bring');
    const { element, parts } = field('south_roof');
    expect(element.localName).toBe('a');
    expect(element.attributes.href).toBe('/bright-side/solar');
    expect([parts.name.textContent, parts.value.textContent]).toEqual(['South roof', '21.0\u00a0kWh']);
    element.click();
    expect(card._surfaces.follow).toHaveBeenCalledTimes(1);
    expect(picture.fields.size).toBe(4);
  });

  it('say it in German too', () => {
    const { label } = cardAt(12, { language: 'de', listed: [cellKey('south_roof', '1.1')] });
    expect(label('south_roof')).toBe('South roof: 21,0\u00a0kWh, 64\u00a0% von dem, was heute kommen soll, braucht dich: 1');
  });

  it('look the same when they are measured as a whole', () => {
    const { label, has } = cardAt(12, { plant: STRINGS });
    expect(label('south_string')).toBe('South string: 4.2\u00a0kWh, 64\u00a0% of what today should bring');
    expect(has('south_string', 'unknown') || has('south_string', 'barless')).toBe(false);
  });

  it('are unknown without values, never 0', () => {
    const { label, field, has } = cardAt(12, { known: (c) => c.surface.id !== 'garage' });
    expect(label('garage')).toBe('Garage: unknown');
    expect(field('garage').parts.value.textContent).toBe('–');
    expect([has('garage', 'unknown'), has('garage', 'barless')]).toEqual([true, true]);
    expect(has('south_roof', 'unknown')).toBe(false);
  });

  it('have no bar without a forecast', () => {
    const { label, has } = cardAt(12, { source: false });
    expect(label('south_roof')).toBe('South roof: 21.0\u00a0kWh');
    expect(has('south_roof', 'barless')).toBe(true);
  });

  it('are full at night, with the energy of the day', () => {
    const { card, label, field, has } = cardAt(23);
    expect(card._values().over).toBe(true);
    expect(label('garage')).toBe('Garage: 21.6\u00a0kWh');
    const { fill, track } = field('garage').parts;
    expect([has('garage', 'barless'), fill.attributes.width]).toEqual([false, track.attributes.width]);
  });

  it('are empty before sunrise, and not hatched while the inverters sleep', () => {
    const { label, field, has } = cardAt(2, { known: (c) => c.surface.id !== 'garage' });
    expect(label('south_roof')).toBe('South roof: 0.0\u00a0kWh, 0\u00a0% of what today should bring');
    expect(Number(field('south_roof').parts.fill.attributes.width)).toBe(0);
    expect(label('garage')).toBe('Garage: Nothing recorded today yet');
    expect([field('garage').parts.value.textContent, has('garage', 'unknown')]).toEqual(['–', false]);
  });

  it('claim nothing while the day is being read, nor when it cannot be', () => {
    const reading = cardAt(12, { day: false, settled: false });
    expect(reading.label('garage')).toBe('Garage: Loading …');
    expect([reading.field('garage').parts.value.textContent, reading.has('garage', 'unknown')]).toEqual(['', false]);
    const failed = cardAt(12, { day: false });
    expect([failed.label('garage'), failed.has('garage', 'unknown')]).toEqual(['Garage: unknown', true]);
  });

  it('show the time the sun is dragged to', () => {
    const { card, label, picture } = cardAt(12);
    const at = (hour) => {
      card._at = START + hour * HOUR;
      card._renderHouse(card._values(card._at));
      return label('south_roof');
    };
    expect(at(8)).toMatch(/^South roof: 9\.\d\u00a0kWh, 2\d\u00a0%/);
    expect(picture.root.classList.contains('guess')).toBe(false);
    expect(at(15)).toMatch(/^South roof: about 27\.0\u00a0kWh, 82\u00a0%/);
    expect(picture.root.classList.contains('guess')).toBe(true);
  });

  it('have the number of their listed panels in the corner, also when one leaves the list', () => {
    const [a, b, , , , north] = cellsOf(GABLE).map((c) => c.key);
    const { card, field, label, has } = cardAt(12, { listed: [a, b, north] });
    const corner = (id) => (has(id, 'listed') ? field(id).parts.count.textContent : null);
    expect(['south_roof', 'north_roof', 'garage'].map(corner)).toEqual([2, 1, null]);
    expect(label('south_roof')).toMatch(/, needs you: 2$/);
    card.setListed([b]);
    expect(['south_roof', 'north_roof', 'garage'].map(corner)).toEqual([1, null, null]);
    expect(label('north_roof')).not.toContain('needs you');
  });

  it('light up for any of their panels, and scroll into view', () => {
    const { card, picture, field, has } = cardAt(12);
    const { element } = field('south_roof');
    element.scrollIntoView = vi.fn();
    card.highlight(cellKey('south_roof', '2.1'), { reveal: true });
    expect([has('south_roof', 'spot'), has('garage', 'spot'), picture.root.classList.contains('spotting')]).toEqual([true, false, true]);
    expect(element.scrollIntoView).toHaveBeenCalled();
    card.highlight(null);
    expect([has('south_roof', 'spot'), picture.root.classList.contains('spotting')]).toEqual([false, false]);
  });

  it('tell the page that somebody points at them', () => {
    const { card } = cardAt(12);
    const said = [];
    card.dispatchEvent = (event) => said.push(event.detail);
    const root = new FakeElement('svg');
    card._pointing(root);
    const event = Object.assign(new Event('pointerover'), { pointerType: 'mouse' });
    Object.defineProperty(event, 'target', { value: { closest: () => ({ dataset: { surface: 'garage' } }) } });
    root.dispatchEvent(event);
    expect(said).toEqual([{ by: 'hover', key: null, surface: 'garage' }]);
  });
});

describe('the page around them', () => {
  const cells = cellsOf(GABLE);

  it('lights all rows of a surface, and the surface for a row', () => {
    const card = { highlight: vi.fn(), mayAccept: () => false };
    const tab = new TodayTab({ words: pageTextFor('en'), number: String, clock: String, admin: false, small: false, quips: false, card });
    const [a, b, north] = [cells[0], cells[1], cells[5]];
    tab.fillLooks([a, b, north].map((cell) => ({ cell, kind: 'nothing', days: 3 })));
    const lit = () => [...tab.listed.values()].map((row) => row.classList.contains('spot'));
    tab.point({ by: 'hover', key: null, surface: 'south_roof' });
    expect(lit()).toEqual([true, true, false]);
    expect(card.highlight).toHaveBeenLastCalledWith(a.key, { reveal: false });
    tab.point({ by: 'hover', key: null, surface: 'garage' });
    expect(lit()).toEqual([false, false, false]);
    expect(card.highlight).toHaveBeenLastCalledWith(null, { reveal: false });
    tab.point({ by: 'focus', key: north.key });
    expect(lit()).toEqual([false, false, true]);
  });

  it('tells the card where they lead to, and every panel it lists', () => {
    vi.stubGlobal('history', { pushState: vi.fn() });
    const made = Object.assign(new FakeElement('card'), { setConfig: vi.fn(), showSurfaces: vi.fn(), setListed: vi.fn(), insight: null, trouble: 'loading' });
    document.createElement = (name) => (name === 'bright-side-card' ? made : new FakeElement(name));
    const page = new BrightSidePage();
    Object.assign(page, {
      _hass: { themes: {}, language: 'en' }, _route: { prefix: '/bright-side', path: '/today/abc' }, plantId: 'abc', shadowRoot: new FakeElement('root'),
      classList: { toggle: vi.fn() }, tab: 'today', navigate: vi.fn(),
    });
    page.build();
    const [href, follow] = made.showSurfaces.mock.lastCall;
    expect(href).toBe('/bright-side/solar/abc');
    const click = (more) => Object.assign(new Event('click', { cancelable: true }), more);
    const plain = click();
    follow(plain);
    expect(plain.defaultPrevented).toBe(true);
    expect(page.navigate.mock.calls).toEqual([['/bright-side/solar/abc']]);
    // A new tab is the business of the browser.
    follow(click({ ctrlKey: true }));
    expect(page.navigate).toHaveBeenCalledTimes(1);

    const looks = [{ cell: cells[0], kind: 'nothing' }, { cell: cells[1], kind: 'weak' }];
    made.insight = { settled: true, values: {}, dark: false };
    Object.assign(page, { judge: () => ({ total: 2, compared: 2, good: 1, mute: false, looks }) });
    page.tabs.set('today', { root: new FakeElement('div'), update: vi.fn() });
    page.update();
    expect(made.setListed).toHaveBeenLastCalledWith([cells[0].key, cells[1].key]);
  });
});
