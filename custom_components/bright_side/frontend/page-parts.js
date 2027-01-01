// Building blocks of the page: boxes that are only rebuilt when what they say
// has changed, buttons that ask first, and the chart.

import { html, svg } from './picture.js';

/** Where surfaces, sources and sensors are set up. */
export const SETTINGS = '/config/integrations/integration/bright_side';

/**
 * Fill `host` anew, but only if `says` differs from the last time. States
 * arrive every few seconds; rebuilding would end a selection of text, and a
 * click that is just happening.
 */
export function keep(host, says, build) {
  const key = JSON.stringify(says);
  if (host.says === key) return;
  host.says = key;
  const focus = host.getRootNode().activeElement?.dataset?.focus;
  host.replaceChildren(...build().filter((child) => child !== null && child !== undefined));
  if (focus) host.querySelector(`[data-focus="${CSS.escape(focus)}"]`)?.focus({ preventScroll: true });
}

export const box = (title, ...children) =>
  html('section', { className: 'box' }, title ? html('h2', { textContent: title }) : null, ...children);

/** Names and values, one below the other. */
export const rows = (pairs) =>
  html('dl', {}, ...pairs.map(([name, value]) =>
    html('div', {}, html('dt', { textContent: name }), value instanceof Node ? html('dd', {}, value) : html('dd', { textContent: value }))));

/**
 * A button; one with `sure` asks before it does anything. `focus` names it, so
 * that it keeps the focus when its box is filled anew.
 */
export function button({ text, label = text, sure, focus, run, className = '' }) {
  const element = html('button', { type: 'button', textContent: text, className, attributes: { 'aria-label': label } });
  if (focus) element.dataset.focus = focus;
  const calm = () => {
    element.textContent = text;
    element.setAttribute('aria-label', label);
    element.classList.remove('sure');
  };
  element.addEventListener('click', () => {
    if (sure && !element.classList.contains('sure')) {
      element.textContent = sure;
      element.setAttribute('aria-label', sure);
      element.classList.add('sure');
      return;
    }
    calm();
    run(element);
  });
  element.addEventListener('blur', calm);
  return element;
}

const WIDTH = 1000;
const HEIGHT = 160;
// Arrow keys of a slider that runs from left to right.
const KEYS = { ArrowLeft: -1, ArrowRight: 1, ArrowDown: -1, ArrowUp: 1, PageDown: -4, PageUp: 4, Home: -Infinity, End: Infinity };

/**
 * Measured as bars, expected as a line, over the same slots.
 *
 * `update` takes { slots: [{ name, measured, expected, note }], top, unit,
 * ticks: [[slot, text]], write, names, label, joined }. Point at a slot, or
 * move through them with the arrow keys: its values appear in the legend, so
 * nothing depends on hitting a thin bar. `joined` draws the line through,
 * otherwise every slot has its own stroke.
 */
export class Chart {
  constructor() {
    this.at = null;
    this.parts = { when: html('span', { className: 'when' }), measured: html('b'), expected: html('b'), note: html('span') };
    this.names = { measured: html('span'), expected: html('span'), note: html('span') };
    const key = (name) => html('span', { className: `key for-${name}` }, html('i'), this.names[name], ' ', this.parts[name]);
    this.keys = { measured: key('measured'), expected: key('expected'), note: key('note') };
    this.legend = html('div', { className: 'legend', attributes: { 'aria-hidden': 'true' } }, ...Object.values(this.keys), this.parts.when);
    this.plot = html('div', { className: 'plot', tabIndex: 0, attributes: { role: 'slider' } });
    this.ticks = html('div', { className: 'ticks', attributes: { 'aria-hidden': 'true' } });
    this.root = html('div', { className: 'chart' }, this.legend, this.plot, this.ticks);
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
      if (!by) return;
      event.preventDefault();
      const last = this.model.slots.length - 1;
      const from = this.at ?? (by > 0 ? -1 : last + 1);
      this.choose(Math.min(last, Math.max(0, from + by)));
    });
  }

  update(model) {
    this.model = model;
    keep(this.plot, [model.slots, model.top, model.label, model.joined], () => this.draw());
    keep(this.ticks, model.ticks, () => model.ticks.map(([slot, textContent]) => {
      const tick = html('span', { textContent });
      tick.style.left = `${(slot / model.slots.length) * 100}%`;
      return tick;
    }));
    this.plot.setAttribute('aria-label', model.label);
    this.plot.setAttribute('aria-valuemin', 0);
    this.plot.setAttribute('aria-valuemax', model.slots.length - 1);
    for (const [name, key] of Object.entries(this.keys)) {
      this.names[name].textContent = model.names[name] ?? '';
      // Only what is in the picture is explained.
      key.hidden = !model.slots.some((slot) => slot[name] !== null && slot[name] !== undefined);
    }
    this.choose(this.at !== null && this.at < model.slots.length ? this.at : null);
  }

  draw() {
    const { slots, top, joined, unit, write } = this.model;
    const wide = WIDTH / slots.length;
    const high = (value) => HEIGHT - (value / top) * HEIGHT;
    const picture = svg('svg', { viewBox: `0 0 ${WIDTH} ${HEIGHT}`, preserveAspectRatio: 'none', 'aria-hidden': 'true' });
    for (const share of [0, 0.5, 1]) {
      picture.append(svg('line', { class: share ? 'grid' : 'grid base', x2: WIDTH, y1: HEIGHT * (1 - share), y2: HEIGHT * (1 - share) }));
    }
    const gap = Math.min(wide * 0.18, 4);
    let path = '';
    let open = false;
    slots.forEach(({ measured, expected, note }, i) => {
      if (measured > 0) {
        const y = high(measured);
        picture.append(svg('rect', { class: 'bar', x: i * wide + gap, y, width: wide - 2 * gap, height: HEIGHT - y }));
      }
      if (note) picture.append(svg('rect', { class: 'out', x: i * wide + gap, y: HEIGHT - 10, width: wide - 2 * gap, height: 10 }));
      if (expected === null) {
        open = false;
        return;
      }
      const y = high(expected).toFixed(1);
      if (joined) path += `${open ? 'L' : 'M'}${((i + 0.5) * wide).toFixed(1)} ${y}`;
      else path += `M${(i * wide + gap / 2).toFixed(1)} ${y}H${((i + 1) * wide - gap / 2).toFixed(1)}`;
      open = true;
    });
    // A line through the bars stands out from them, a stroke on one needs not.
    if (path && joined) picture.append(svg('path', { class: 'line under', d: path }));
    if (path) picture.append(svg('path', { class: 'line', d: path }));
    this.mark = html('div', { className: 'mark', hidden: true });
    const scale = html('span', { className: 'scale', textContent: `${write(top)} ${unit}`, attributes: { 'aria-hidden': 'true' } });
    return [picture, this.mark, scale];
  }

  choose(at) {
    this.at = at;
    const { slots, unit, write, names } = this.model;
    const slot = at === null ? null : slots[at];
    const say = (value) => (value === null || value === undefined ? '–' : `${write(value)} ${unit}`);
    this.mark.hidden = !slot;
    if (slot) {
      this.mark.style.left = `${(at / slots.length) * 100}%`;
      this.mark.style.width = `${100 / slots.length}%`;
    }
    this.parts.when.textContent = slot?.name ?? '';
    this.parts.note.textContent = slot?.note ?? '';
    this.parts.measured.textContent = slot && !slot.note ? say(slot.measured) : '';
    this.parts.expected.textContent = slot && !slot.note ? say(slot.expected) : '';
    this.plot.setAttribute('aria-valuenow', at ?? 0);
    this.plot.setAttribute('aria-valuetext', !slot ? this.model.label
      : slot.note ? `${slot.name}: ${slot.note}`
      : `${slot.name}: ${names.measured} ${say(slot.measured)}, ${names.expected} ${say(slot.expected)}`);
  }
}

/** A round number at or a little above `value`, as the top of a scale. */
export function topOf(value) {
  if (!(value > 0)) return 1;
  const power = 10 ** Math.floor(Math.log10(value));
  return [1, 1.5, 2, 3, 4, 5, 6, 8, 10].find((n) => n * power >= value - 1e-9) * power;
}
