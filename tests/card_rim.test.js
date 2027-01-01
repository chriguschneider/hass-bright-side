// The rim as the card draws it, over many places, days, times of the day and
// sizes of the tile: sunrise and sunset stand on a straight piece of the edge,
// and no writing covers another one or the line.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BrightSideCard } from '../custom_components/bright_side/frontend/bright-side-card.js';
import { sunDay } from '../custom_components/bright_side/frontend/day.js';
import { boxesOf, hits } from '../custom_components/bright_side/frontend/edge.js';
import { textFor } from '../custom_components/bright_side/frontend/text.js';
import { fakeDom, FakeElement } from './fake_dom.js';

const HOUR = 3_600_000;

beforeEach(() => {
  fakeDom(vi);
  vi.stubGlobal('DOMPoint', class {
    constructor(x, y) {
      Object.assign(this, { x, y });
    }

    matrixTransform() {
      return this;
    }
  });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

/** Draw the rim of one tile; what is on it, as boxes. */
function rimOf({ width, height, radius, latitude, month, turn, hour }) {
  vi.stubGlobal('getComputedStyle', () => ({ backgroundColor: 'rgb(255, 255, 255)', borderTopLeftRadius: `${radius}px` }));
  const start = Date.UTC(2026, month, 21);
  vi.setSystemTime(start + hour * HOUR);
  const sun = sunDay(Date.now(), start, start + 24 * HOUR, latitude, 0);
  if (!sun.path.length || sun.rise === null || sun.set === null) return null;
  const card = new BrightSideCard();
  const element = () => Object.assign(new FakeElement('div'), { offsetWidth: 34 });
  const rim = new FakeElement('svg');
  Object.assign(card, {
    _words: textFor('en'), _sun: sun, _day: { start, end: start + 24 * HOUR },
    _range: { from: sun.from, home: Date.now(), to: sun.to },
    _hass: { themes: {}, config: { latitude, longitude: 0, time_zone: 'UTC' }, locale: { language: 'de', time_format: '24' } },
    _parts: {
      card: {
        offsetWidth: width, offsetHeight: height, clientLeft: 0, clientTop: 0, classList: { toggle: () => {} }, querySelectorAll: () => [],
        getBoundingClientRect: () => ({ left: 0, top: 0, width }),
      },
      picture: { root: { getScreenCTM: () => ({}) }, layout: { house: { x: width * 0.15, y: height * 0.35, w: width * 0.6, h: height * 0.5 }, turn } },
      rim, sun: element(), time: element(),
    },
  });
  card._renderRim();

  const pointsOf = (d) => d.slice(1).split('L').map((p) => {
    const [x, y] = p.split(' ').map(Number);
    return { x, y };
  });
  const of = (name) => rim.children.filter((c) => c.attributes.class === name);
  const [x, y] = card._parts.sun.style.transform.match(/-?[\d.]+/g).map(Number);
  const [tx, ty, angle] = card._parts.time.style.transform.match(/-?[\d.]+/g).map(Number);
  return {
    runs: of('run').map((p) => pointsOf(p.attributes.d)),
    line: ['ahead', 'gone'].flatMap((name) => of(name)).flatMap((p) => pointsOf(p.attributes.d)),
    letters: rim.children.filter((c) => c.localName === 'text' && c.attributes.class === undefined)
      .map((t) => ({ x: Number(t.attributes.x), y: Number(t.attributes.y), w: 10, h: 10 })),
    ring: { x, y, w: 20, h: 20 },
    now: { x: tx, y: ty, w: angle ? 11 : 34, h: angle ? 34 : 11 },
  };
}

function faults({ runs, line, letters, ring, now }, { width, height }) {
  const found = [];
  if (runs.length !== 2) return ['a time is missing'];
  const taken = runs.map((run) => boxesOf(run, 11));
  for (const run of runs) {
    const straight = (axis) => run.every((p) => Math.abs(p[axis] - run[0][axis]) <= 0.6);
    if (!straight('x') && !straight('y')) found.push('around a corner');
    // Not shorter than the writing on it.
    if (run.length < 29) found.push('too short');
    if (run.some((p) => p.x < 6 || p.y < 6 || p.x > width - 6 || p.y > height - 6)) found.push('off the tile');
    // Half a line of text and half the width of the line beside it.
    if (run.some((a) => line.some((b) => Math.hypot(a.x - b.x, a.y - b.y) < 6))) found.push('on the line');
  }
  if (taken[0].some((a) => taken[1].some((b) => hits(a, b, -3)))) found.push('on each other');
  for (const box of taken.flat()) {
    if (letters.some((letter) => hits(box, letter, 0))) found.push('on a letter');
    if (hits(box, now, -1)) found.push('under the time of now');
    if (hits(box, ring, -2)) found.push('under the sun');
  }
  return [...new Set(found)];
}

const WIDTHS = [320, 336, 366, 390, 480, 600, 760, 900, 1100, 1300];
const HEIGHTS = [260, 320, 390, 460, 560, 700, 900];
const LATITUDES = [-34, 0, 40, 47, 52, 60, 64];

describe('the rim of the tile', () => {
  it.each([['of the page', 32], ['of a dashboard', 12]])('keeps its times straight and apart, %s', (_, radius) => {
    vi.useFakeTimers();
    // The same cases on every run.
    let seed = 1;
    const below = (n) => {
      seed = (seed * 48271) % 2147483647;
      return seed % n;
    };
    const pick = (list) => list[below(list.length)];
    const wrong = [];
    let seen = 0;
    for (let i = 0; i < 1500; i++) {
      const size = { width: pick(WIDTHS), height: pick(HEIGHTS) };
      const what = { ...size, radius, latitude: pick(LATITUDES), month: below(12), turn: below(72) * 5, hour: below(96) / 4 };
      const drawn = rimOf(what);
      if (!drawn) continue;
      seen++;
      const found = faults(drawn, size);
      if (found.length) wrong.push({ ...what, found: found.join(', ') });
    }
    expect(seen).toBeGreaterThan(1200);
    const kinds = wrong.flatMap((w) => w.found.split(', ')).reduce((sum, k) => ({ ...sum, [k]: (sum[k] ?? 0) + 1 }), {});
    expect([kinds, wrong.slice(0, 3)]).toEqual([{}, []]);
    // 1500 drawings take two seconds here and more than five on a busy runner.
  }, 30_000);
});
