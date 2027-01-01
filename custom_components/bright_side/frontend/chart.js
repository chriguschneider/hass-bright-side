// The chart of page and pop-ups. What was measured is filled, what is expected
// is pale, a comparison is a dashed line, and what nobody knows is hatched:
// never empty, never zero. While it is still being read, it is a calm grey
// field instead. "Now" is a red line with a dot.

import { isPlain, keep } from './look.js';
import { html, svg } from './picture.js';

const WIDTH = 1000;
const HEIGHT = 160;
const QUARTER = 900_000;
// Statistics are written a little late: only after this is a value missing.
const LATE = 600_000;
// Arrow keys of a slider that runs from left to right.
const KEYS = { ArrowLeft: -1, ArrowRight: 1, ArrowDown: -1, ArrowUp: 1, PageDown: -4, PageUp: 4, Home: -Infinity, End: Infinity };
// How much of its slot a bar takes that has the expected one behind it.
const BEFORE = 0.5;

const HATCH = 'repeating-linear-gradient(135deg, var(--bs-soft-strong) 0 2px, transparent 2px 7px)';

export const CHART_STYLE = `
  .chart { margin-top: 8px; }
  .plot { position: relative; height: 170px; margin-top: 28px; border-bottom: 1px solid var(--divider-color); touch-action: pan-y; cursor: crosshair; }
  .plot svg { display: block; width: 100%; height: 100%; }
  .plot .bar { fill: var(--bs-sun); }
  .plot .bar.expected { opacity: 0.38; }
  .plot .out { fill: var(--secondary-text-color); opacity: 0.35; }
  .plot .compared { fill: none; stroke: var(--bs-moon); stroke-width: 2; stroke-dasharray: 6 4; stroke-linejoin: round; vector-effect: non-scaling-stroke; }
  .plot .nobody { position: absolute; top: 0; bottom: 0; background: ${HATCH}; }
  .plot .waiting { position: absolute; top: 0; bottom: 0; border-radius: 8px; background: var(--bs-soft);
    animation: bs-appear 0.2s 1s backwards, bs-breathe 1.6s 1.2s ease-in-out infinite alternate; }
  .plot .now { position: absolute; top: -4px; bottom: 0; width: 2px; margin-left: -1px; background: var(--bs-now);
    box-shadow: 0 0 0 1px var(--card-background-color, #fff); pointer-events: none; }
  .plot .now::before { content: ''; position: absolute; top: -5px; left: -4px; width: 10px; height: 10px; border-radius: 50%; background: var(--bs-now); }
  .plot .chosen { position: absolute; top: 0; bottom: 0; background: var(--bs-soft-strong); pointer-events: none; }
  .plot .most { position: absolute; padding-bottom: 2px; color: var(--primary-text-color); font-size: 12px; font-weight: 600; line-height: 1.2;
    white-space: nowrap; font-variant-numeric: tabular-nums; pointer-events: none;
    /* A rim in the colour behind the chart keeps it readable on the dashed line. */
    -webkit-text-stroke: 4px var(--bs-paper, var(--card-background-color, #fff)); paint-order: stroke fill; }
  .ticks { position: relative; height: 18px; margin-top: 4px; color: var(--secondary-text-color); font-size: 12px; font-variant-numeric: tabular-nums; }
  .ticks span { position: absolute; transform: translateX(-50%); white-space: nowrap; }
  .ticks span.first { transform: none; }
  .legend { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 16px; min-height: 1.4em; margin-top: 8px; color: var(--secondary-text-color); font-size: 13px;
    font-variant-numeric: tabular-nums; }
  .legend .key { display: inline-flex; align-items: center; gap: 6px; }
  .legend b, .legend .when { color: var(--primary-text-color); font-weight: 600; }
  .legend i { flex: none; width: 14px; height: 10px; border-radius: 3px; background: var(--bs-sun); }
  .legend .for-expected i { opacity: 0.38; }
  .legend .for-compared i { height: 0; border-top: 2px dashed var(--bs-moon); border-radius: 0; background: none; }
  .legend .for-unknown i { box-sizing: border-box; border: 1px solid var(--bs-soft-strong); background: ${HATCH}; }
  .legend .for-note i { background: var(--secondary-text-color); opacity: 0.35; }
  .legend .when { margin-inline-start: auto; }
`;

const isKnown = (value) => value !== null && value !== undefined;
const VALUES = ['measured', 'expected', 'compared'];
const KEYS_OF = [...VALUES, 'unknown', 'note'];

/**
 * A quarter of an hour for the chart, from a measured and an expected value.
 *
 * What is over is measured or unknown, what lies ahead expected or unknown.
 * `compared` is the forecast for what is over. Without any forecast nothing is
 * said about what lies ahead: that is not a hole in something known. `dim` is
 * whether there is too little light for a value; then none is missing.
 */
export function slotOf({ time, measured = null, forecast = null, dim = false }, now, hasForecast) {
  const over = time + QUARTER <= now - LATE;
  const value = measured === null && !over ? forecast : null;
  return {
    time, measured, expected: value,
    compared: time + QUARTER <= now ? forecast : null,
    unknown: !dim && measured === null && value === null && (over || hasForecast),
  };
}

/** Where a time lies among quarters, for the line of now; null when it is not among them. */
export function placeOf(now, slots) {
  const place = slots.length ? (now - slots[0].time) / QUARTER : 0;
  return place > 0 && place < slots.length ? place : null;
}

/** The slots that begin with a full hour, every `each` of the clock: [[slot, text]]. */
export function ticksOf(slots, hass, write, each = 3) {
  const clock = new Intl.DateTimeFormat('en-US', { timeZone: hass.config?.time_zone, hourCycle: 'h23', hour: 'numeric', minute: 'numeric' });
  return slots.flatMap(({ time }, i) => {
    const { hour, minute } = Object.fromEntries(clock.formatToParts(time).map((p) => [p.type, Number(p.value)]));
    return minute === 0 && hour % each === 0 && i < slots.length - 1 ? [[i, write(time)]] : [];
  });
}

/**
 * `update` takes { slots: [{ name, measured, expected, compared, unknown,
 * note }], top, unit, ticks: [[slot, text]], now, write, names, label, pairs,
 * waiting }. While `waiting` what is unknown is still being read.
 *
 * `top` is the value at the upper edge, `now` a place in slots or null. With
 * `pairs` the expected bar stands behind the measured one. Point at a slot, or
 * move through them with the arrow keys: its values appear in the legend, so
 * nothing depends on hitting a thin bar.
 */
export class Chart {
  constructor() {
    this.at = null;
    const key = (name) => {
      const parts = { name: html('span'), value: html('b') };
      return { ...parts, root: html('span', { className: `key for-${name}` }, html('i'), parts.name, parts.value) };
    };
    this.keys = Object.fromEntries(KEYS_OF.map((name) => [name, key(name)]));
    this.when = html('span', { className: 'when' });
    this.legend = html('div', { className: 'legend', attributes: { 'aria-hidden': 'true' } }, ...Object.values(this.keys).map((k) => k.root), this.when);
    this.plot = html('div', { className: 'plot', tabIndex: 0, attributes: { role: 'slider' } });
    this.ticks = html('div', { className: 'ticks', attributes: { 'aria-hidden': 'true' } });
    this.root = html('div', { className: 'chart' }, this.plot, this.ticks, this.legend);
    const point = (event) => {
      const { left, width } = this.plot.getBoundingClientRect();
      const count = this.model.slots.length;
      this.choose(Math.min(count - 1, Math.max(0, Math.floor(((event.clientX - left) / width) * count))));
    };
    this.plot.addEventListener('pointermove', point);
    this.plot.addEventListener('pointerdown', point);
    this.plot.addEventListener('pointerleave', (event) => {
      // A finger that is lifted leaves too; its answer stays to be read.
      if (event.pointerType === 'mouse') this.choose(null);
    });
    this.plot.addEventListener('blur', () => this.choose(null));
    this.plot.addEventListener('keydown', (event) => {
      const by = KEYS[event.key];
      if (!by || !isPlain(event)) return;
      event.preventDefault();
      const last = this.model.slots.length - 1;
      const from = this.at ?? (by > 0 ? -1 : last + 1);
      this.choose(Math.min(last, Math.max(0, from + by)));
    });
  }

  update(model) {
    this.model = model;
    keep(this.plot, [model.slots, model.top, model.label, model.pairs, model.now, model.waiting], () => this.draw());
    keep(this.ticks, model.ticks, () => model.ticks.map(([slot, textContent]) => {
      const tick = html('span', { textContent, className: slot ? '' : 'first' });
      tick.style.left = `${(slot / model.slots.length) * 100}%`;
      return tick;
    }));
    const label = model.waiting ? `${model.label}, ${model.names.waiting}` : model.label;
    this.plot.setAttribute('aria-label', label);
    this.plot.setAttribute('aria-valuemin', 0);
    this.plot.setAttribute('aria-valuemax', model.slots.length - 1);
    for (const [name, { root, name: words }] of Object.entries(this.keys)) {
      words.textContent = model.names[name] ?? '';
      // Only what is in the picture is explained.
      root.hidden = !model.slots.some((slot) => (name === 'unknown' ? slot.unknown && !model.waiting : isKnown(slot[name])));
    }
    this.choose(this.at !== null && this.at < model.slots.length ? this.at : null);
  }

  draw() {
    const { slots, pairs, unit, write, now = null, waiting } = this.model;
    const top = this.model.top || 1;
    const wide = WIDTH / slots.length;
    const high = (value) => HEIGHT - (value / top) * HEIGHT;
    const gap = Math.min(wide * 0.14, 4);
    const picture = svg('svg', { viewBox: `0 0 ${WIDTH} ${HEIGHT}`, preserveAspectRatio: 'none', 'aria-hidden': 'true' });
    const bar = (i, value, name, share = 1) => {
      if (!(value > 0)) return;
      const width = (wide - 2 * gap) * share;
      picture.append(svg('rect', { class: name, x: (i + 0.5) * wide - width / 2, y: high(value), width, height: HEIGHT - high(value) }));
    };
    let path = '';
    let open = false;
    slots.forEach(({ measured, expected, compared, note }, i) => {
      bar(i, expected, 'bar expected');
      bar(i, measured, 'bar', pairs ? BEFORE : 1);
      if (note && isKnown(measured)) picture.append(svg('rect', { class: 'out', x: i * wide + gap, y: HEIGHT - 8, width: wide - 2 * gap, height: 8 }));
      if (isKnown(compared)) path += `${open ? 'L' : 'M'}${((i + 0.5) * wide).toFixed(1)} ${high(compared).toFixed(1)}`;
      open = isKnown(compared);
    });
    if (path) picture.append(svg('path', { class: 'compared', d: path }));
    const at = (element, slot, width = 0) => {
      element.style.left = `${(slot / slots.length) * 100}%`;
      if (width) element.style.width = `${(width / slots.length) * 100}%`;
      return element;
    };
    // One field for quarters side by side, so that its stripes run through.
    const holes = [];
    slots.forEach(({ unknown }, i) => {
      if (!unknown) return;
      const last = holes.at(-1);
      if (last && last.from + last.count === i) last.count++;
      else holes.push({ from: i, count: 1 });
    });
    this.mark = html('div', { className: 'chosen', hidden: true });
    return [
      picture,
      ...holes.map(({ from, count }) => at(html('div', { className: waiting ? 'waiting' : 'nobody' }), from, count)),
      this.mark,
      now === null ? null : at(html('div', { className: 'now' }), now),
      this.most(slots, top, unit, write),
    ];
  }

  /** The highest bar says its value; that is the scale of the picture. */
  most(slots, top, unit, write) {
    const size = ({ measured, expected }) => Math.max(measured ?? 0, expected ?? 0);
    const best = slots.reduce((a, slot, i) => (size(slot) > size(slots[a] ?? {}) ? i : a), 0);
    const value = slots.length ? size(slots[best]) : 0;
    if (!value) return null;
    const label = html('span', { className: 'most', textContent: `${write(value)}\u00a0${unit}`, attributes: { 'aria-hidden': 'true' } });
    const place = (best + 0.5) / slots.length;
    label.style.left = `${place * 100}%`;
    label.style.bottom = `${(value / top) * 100}%`;
    // At the edges it grows inwards, and beside "now" away from its dot.
    const beside = this.model.now == null ? 1 : place - this.model.now / slots.length;
    const near = Math.abs(beside) < 0.12;
    if (near) label.style.left = `calc(${(place - beside) * 100}% ${beside < 0 ? '-' : '+'} 8px)`;
    const inwards = near ? beside >= 0 : place < 0.1;
    label.style.transform = `translateX(${inwards ? 0 : near || place > 0.9 ? -100 : -50}%)`;
    return label;
  }

  choose(at) {
    this.at = at;
    const { slots, unit, write, names } = this.model;
    const slot = at === null ? null : slots[at];
    const say = (name) => (isKnown(slot[name]) ? `${write(slot[name])}\u00a0${unit}` : null);
    this.mark.hidden = !slot;
    if (slot) {
      this.mark.style.left = `${(at / slots.length) * 100}%`;
      this.mark.style.width = `${100 / slots.length}%`;
    }
    this.when.textContent = slot ? [slot.name, slot.note ?? (slot.unknown ? names[this.model.waiting ? 'waiting' : 'unknown'] : null)].filter(Boolean).join(': ') : '';
    const said = slot ? VALUES.map((name) => [name, say(name)]).filter(([, value]) => value !== null) : [];
    for (const name of VALUES) this.keys[name].value.textContent = slot ? say(name) ?? '–' : '';
    this.plot.setAttribute('aria-valuenow', at ?? 0);
    this.plot.setAttribute('aria-valuetext', slot
      ? [this.when.textContent, ...said.map(([name, value]) => `${names[name]} ${value}`)].join(', ')
      : this.model.label);
  }
}

/** The highest value of all slots: the top of a scale they share. */
export const topOf = (...courses) =>
  Math.max(0, ...courses.flat().flatMap((slot) => VALUES.map((name) => slot[name] ?? 0)));
