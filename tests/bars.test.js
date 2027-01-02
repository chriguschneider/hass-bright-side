// The bars over time of the page, in Node: scale, names below, values above,
// picking a bar, and what a screen reader gets.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BARS_STYLE, bars, labelled, topOfScale } from '../custom_components/bright_side/frontend/page-bars.js';
import { textFor } from '../custom_components/bright_side/frontend/text.js';
import { fakeDom, FakeElement } from './fake_dom.js';

beforeEach(() => fakeDom(vi));
afterEach(() => vi.unstubAllGlobals());

const write = String;
const week = (values) => values.map((full, i) => ({ label: `D${i + 1}`, full }));
const all = (element, test) => [element, ...element.children.flatMap((c) => (c instanceof FakeElement ? all(c, test) : []))].filter(test);
const byName = (element, name) => all(element, (e) => e.localName === name);
const byClass = (element, name) => all(element, (e) => e.className.split(' ').includes(name));
const area = (chart) => byClass(chart, 'area')[0];
const columns = (chart) => byClass(chart, 'column');
const heights = (chart) => columns(chart).map((c) => c.children.filter((e) => e.localName === 'i').map((e) => e.style.height));
const above = (chart) => byName(chart, 'b').map((e) => e.textContent);
const below = (chart) => byClass(chart, 'scale')[0].children.map((e) => e.textContent);
const legend = (chart) => byClass(chart, 'bar-legend')[0]?.said.split(' ').join(' ') ?? '';
const table = (chart) => byName(chart, 'tr').map((row) => row.children.map((c) => c.textContent));

const send = (element, type, properties = {}) => {
  const event = Object.assign(new Event(type, { cancelable: true }), properties);
  element.dispatchEvent(event);
  return event;
};
const key = (chart, name) => send(area(chart), 'keydown', { key: name });
/** A chart that is 700 px wide, starting at 100 px. */
const wide = (chart) => {
  area(chart).getBoundingClientRect = () => ({ left: 100, width: 700 });
  return chart;
};

describe('the scale', () => {
  it.each([
    [[3], 3], [[7.2], 8], [[101], 125], [[12000, 40], 12500], [[0.3], 0.3], [[0.07, 0.02], 0.08], [[450], 500],
  ])('ends at a round step above %j', (values, top) => {
    expect(topOfScale(values)).toBe(top);
  });

  it('is 1 when all is zero, unknown or nothing', () => {
    expect([topOfScale([0, 0]), topOfScale([null, undefined, NaN]), topOfScale([])]).toEqual([1, 1, 1]);
  });

  it('is shared by bars, comparison, line and threshold', () => {
    const chart = bars({ entries: [{ label: 'a', full: 2, pale: 4 }, { label: 'b', full: 1 }], line: { values: [8, 6] }, threshold: { value: 10 } });
    expect(heights(chart)).toEqual([['40%', '20%'], ['0%', '10%']]);
    expect(byClass(chart, 'limit')[0].style.bottom).toBe('100%');
    expect(byName(chart, 'path')[0].attributes.d).toBe('M25.00 20.00L75.00 40.00');
  });

  it('draws nothing for zero and says it', () => {
    const chart = bars({ entries: week([0, 0, 0]), write });
    expect(heights(chart)).toEqual([[], [], []]);
    expect(above(chart)).toEqual(['0', '0', '0']);
    expect(legend(chart)).toBe('');
  });

  it('takes a single entry', () => {
    const chart = wide(bars({ entries: [{ label: 'now', full: 4, current: true }], write }));
    expect([heights(chart), below(chart), above(chart)]).toEqual([[['100%']], ['now'], ['4']]);
    key(chart, 'ArrowRight');
    key(chart, 'ArrowRight');
    expect(area(chart).attributes['aria-valuenow']).toBe('0');
  });

  it('takes no entry at all', () => {
    const picked = vi.fn();
    const chart = wide(bars({ entries: [], onPick: picked }));
    key(chart, 'End');
    send(area(chart), 'pointerdown', { clientX: 200 });
    expect(picked).not.toHaveBeenCalled();
  });
});

describe('what is unknown', () => {
  const entries = [{ label: 'Mo', missing: true }, { label: 'Tu', full: 0 }, { label: 'We', full: null, pale: 3, missing: true }];
  const names = { full: { name: 'Measured' }, pale: { name: 'Forecast' } };

  it('is hatched and never drawn as 0', () => {
    const chart = bars({ entries, series: names, write });
    expect(columns(chart).map((c) => c.className)).toEqual(['column unknown', 'column', 'column unknown']);
    expect(heights(chart)).toEqual([[], [], ['100%']]);
    expect(above(chart)).toEqual(['0']);
    expect(legend(chart)).toBe('Forecast No data');
  });

  it('keeps the spoken table in a box that can be small: a table itself cannot, and made the page wider than a phone', () => {
    const [box] = byClass(bars({ entries, series: names, write }), 'spoken');
    expect([box.localName, box.children.map((c) => c.localName)]).toEqual(['div', ['table']]);
  });

  it('is said as unknown, also when all is missing', () => {
    expect(table(bars({ entries, series: names, write, unit: 'kWh' }))).toEqual([
      ['', 'Measured', 'Forecast'], ['Mo', 'unknown', 'unknown'], ['Tu', '0\u00a0kWh', '–'], ['We', 'unknown', '3\u00a0kWh'],
    ]);
    const nothing = bars({ entries: [{ label: 'Mo', missing: true }, { label: 'Tu', missing: true }], words: textFor('de') });
    expect(table(nothing).slice(1)).toEqual([['Mo', 'unbekannt'], ['Tu', 'unbekannt']]);
    expect(heights(nothing)).toEqual([[], []]);
    expect([above(nothing), legend(nothing)]).toEqual([[], 'Keine Daten']);
  });

  it('leaves a gap in the line', () => {
    const chart = bars({ entries: week([1, 1, 1, 1]), line: { values: [2, null, 2, 2] } });
    expect(byName(chart, 'path')[0].attributes.d).toBe('M12.50 0.00h0.01M62.50 0.00L87.50 0.00');
  });
});

describe('the names below', () => {
  it.each([
    [7, [0, 1, 2, 3, 4, 5, 6]], [12, [0, 2, 4, 6, 8, 10]], [24, [0, 4, 8, 12, 16, 20]],
    [28, [0, 4, 8, 12, 16, 20, 24]], [31, [0, 5, 10, 15, 20, 25, 30]],
  ])('are thinned evenly for %i', (count, shown) => {
    expect(labelled(count)).toEqual(shown);
    for (let current = 0; current < count; current++) {
      const some = labelled(count, current);
      expect(some).toContain(current);
      expect(some.length).toBeLessThanOrEqual(7);
      expect(some.at(-1)).toBeLessThan(count);
    }
  });

  it('show the current one bold', () => {
    const entries = Array.from({ length: 12 }, (_, i) => ({ label: `M${i}`, full: 1, current: i === 7 }));
    const chart = bars({ entries });
    expect(below(chart)).toEqual(['M1', 'M3', 'M5', 'M7', 'M9', 'M11']);
    expect(byClass(chart, 'current').map((e) => e.textContent)).toEqual(['M7']);
  });
});

describe('the values above', () => {
  it('stand above up to seven bars, not above more', () => {
    expect(above(bars({ entries: week([1, 2, 3, 4, 5, 6, 7]), write }))).toHaveLength(7);
    expect(above(bars({ entries: week([1, 2, 3, 4, 5, 6, 7, 8]), write }))).toEqual([]);
  });

  it('make room for a line', () => {
    expect(above(bars({ entries: week([1, 2]), line: { values: [1, 2] } }))).toEqual([]);
  });

  it('are the sum of parts, and what is expected where nothing is measured', () => {
    expect(above(bars({ entries: [{ label: 'a', parts: [1, 2, 3] }, { label: 'b', parts: [1, null, 0] }], write }))).toEqual(['6', '1']);
    expect(above(bars({ entries: [{ label: 'a', full: 2, pale: 5 }, { label: 'b', pale: 4 }], write }))).toEqual(['2', '4']);
  });
});

describe('what is drawn', () => {
  it('stacks up to three parts, pale after now, and explains only what is there', () => {
    const chart = bars({
      entries: [{ label: '1', parts: [2, 1, 1, 9] }, { label: '2', parts: [4, 0, 0] }],
      series: { parts: [{ name: 'Sun' }, { name: 'Battery' }, { name: 'Grid' }] }, now: 0.5,
    });
    expect(heights(chart)).toEqual([['50%', '25%', '25%'], ['100%']]);
    expect(columns(chart).map((c) => c.children.filter((e) => e.localName === 'i').map((e) => e.className))).toEqual([
      ['tone-sun', 'tone-panel', 'tone-other last'], ['tone-sun faded last'],
    ]);
    expect(legend(chart)).toBe('Sun Battery Grid');
  });

  it('puts the comparison beside, pale unless it says otherwise', () => {
    const entries = [{ label: 'a', full: 1, pale: 2 }];
    const classes = (series) => columns(bars({ entries, series }))[0].children.filter((e) => e.localName === 'i').map((e) => e.className);
    expect(classes({})).toEqual(['tone-sun faded', 'tone-sun']);
    expect(classes({ pale: { tone: 'other', faded: false } })).toEqual(['tone-other', 'tone-sun']);
  });

  it('keeps both places only where something is compared', () => {
    expect(heights(bars({ entries: [{ label: 'a', full: 2 }, { label: 'b', pale: 1 }] }))).toEqual([['100%'], ['50%']]);
    expect(heights(bars({ entries: [{ label: 'a', full: 2, pale: 2 }, { label: 'b', pale: 1 }] }))).toEqual([['100%', '100%'], ['50%', '0%']]);
  });

  it('has the threshold with its value, the line of now and two heights', () => {
    const chart = bars({ entries: week([1]), threshold: { value: 15, name: 'Reserve' }, unit: '%', now: 0.5, small: true, write });
    expect(byClass(chart, 'limit')[0].said).toBe('15\u00a0%');
    expect(byClass(chart, 'now')[0].style.left).toBe('50%');
    expect(chart.className).toBe('bars small with-values');
    expect(byName(chart, 'caption')[0].textContent).toBe('Reserve 15\u00a0%');
    expect(legend(bars({ entries: week([1]) }))).toBe('');
    expect(byClass(bars({ entries: week([1]), now: null }), 'now')).toEqual([]);
  });

  it('has no colour of its own', () => {
    // The one value is the fallback behind the rim of the line of now, as in chart.js.
    expect(BARS_STYLE.replace('var(--card-background-color, #fff)', '')).not.toMatch(/#[0-9a-f]{3,8}\b|rgba?\(|hsla?\(/i);
  });
});

describe('picking a bar', () => {
  const picking = (values = [1, 2, 3, 4, 5, 6, 7]) => {
    const picked = vi.fn();
    const chart = wide(bars({ entries: week(values), series: { full: { name: 'Measured' } }, unit: 'W', write, label: 'The week', onPick: picked }));
    const read = () => columns(chart).findIndex((c) => c.classList.contains('read'));
    return { chart, picked, read, seen: () => picked.mock.calls.map(([i]) => i) };
  };

  it('follows a pointer and goes back when the mouse leaves', () => {
    const { chart, seen, read } = picking();
    send(area(chart), 'pointermove', { clientX: 250 });
    send(area(chart), 'pointermove', { clientX: 260 });
    expect([read(), chart.className]).toEqual([1, 'bars with-values reading']);
    send(area(chart), 'pointerdown', { clientX: 2000 });
    send(area(chart), 'pointerleave', { pointerType: 'mouse' });
    expect(seen()).toEqual([1, 6, null]);
    expect([read(), chart.className]).toEqual([-1, 'bars with-values']);
  });

  it('keeps what a finger picked, until it scrolls or goes elsewhere', () => {
    const { chart, seen } = picking();
    send(area(chart), 'pointerdown', { clientX: 100 });
    send(area(chart), 'pointerleave', { pointerType: 'touch' });
    expect(seen()).toEqual([0]);
    send(area(chart), 'blur');
    send(area(chart), 'pointerdown', { clientX: 450 });
    send(area(chart), 'pointercancel', { pointerType: 'touch' });
    expect(seen()).toEqual([0, null, 3, null]);
  });

  it('goes through them with the arrow keys, and back with Escape', () => {
    const { chart, seen } = picking();
    expect(area(chart).attributes['aria-valuetext']).toBe('The week');
    expect(key(chart, 'ArrowLeft').defaultPrevented).toBe(true);
    key(chart, 'ArrowLeft');
    expect(area(chart).attributes['aria-valuetext']).toBe('D6: Measured 6\u00a0W');
    key(chart, 'Home');
    key(chart, 'ArrowLeft');
    key(chart, 'End');
    expect(key(chart, 'Escape').defaultPrevented).toBe(true);
    expect(seen()).toEqual([6, 5, 0, 6, null]);
    key(chart, 'ArrowRight');
    expect(seen().at(-1)).toBe(0);
  });

  it('leaves Escape and keys with Alt to the others', () => {
    const { chart, picked } = picking();
    expect(key(chart, 'Escape').defaultPrevented).toBe(false);
    expect(send(area(chart), 'keydown', { key: 'ArrowLeft', altKey: true }).defaultPrevented).toBe(false);
    expect(key(chart, 'a').defaultPrevented).toBe(false);
    expect(picked).not.toHaveBeenCalled();
    expect(area(chart).tabIndex).toBe(0);
  });
});

describe('two charts that are compared', () => {
  const series = { full: { name: 'Measured', keep: true }, pale: { name: 'Forecast' } };
  const chart = (entries, more = {}) => bars({ entries, series, write, beside: true, top: 8, ...more });

  it('share a scale and keep both places and the legend', () => {
    const tomorrow = chart([{ label: 'a', full: null, pale: 4 }]);
    expect(heights(tomorrow)).toEqual([['50%', '0%']]);
    expect(legend(tomorrow)).toBe('Measured Forecast');
    // A screen reader is not read a column of nothing.
    expect(table(tomorrow)[0]).toEqual([undefined, 'Forecast'].map((text) => text ?? ''));
  });

  it('can begin with a picked bar', () => {
    const picked = vi.fn();
    const shown = chart([{ label: 'a', full: 1 }, { label: 'b', full: 2 }], { picked: 1, onPick: picked });
    expect(picked).toHaveBeenLastCalledWith(1);
    expect(area(shown).attributes['aria-valuenow']).toBe('1');
  });
});
