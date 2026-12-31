// Draws a layout as SVG and keeps it up to date. Texts are set with
// textContent: names and states are not trusted markup.

import { BOTTOM, LEFT, RIGHT, TOP, shortLabel } from './layout.js';

const NS = 'http://www.w3.org/2000/svg';
// Units around the facades a finger may miss them by.
const REACH = 9;
// Largest scale, so that a house of four panels does not fill the screen.
const LARGEST = 1.3;
// Text of a panel: in units of the drawing, and in pixels at the least.
const TEXT = 14;
const READABLE = 11;
const SMALLEST = 8.5;

export function svg(name, attributes = {}, ...children) {
  const element = document.createElementNS(NS, name);
  for (const [key, value] of Object.entries(attributes)) {
    if (value !== null && value !== undefined) element.setAttribute(key, value);
  }
  for (const child of children) {
    element.append(child);
  }
  return element;
}

/** An element with properties, attributes in `attributes`, and children. */
export function html(name, { attributes = {}, ...properties } = {}, ...children) {
  const element = Object.assign(document.createElement(name), properties);
  for (const [key, value] of Object.entries(attributes)) element.setAttribute(key, value);
  element.append(...children.filter((c) => c !== null && c !== undefined));
  return element;
}

export const text = (content, attributes) => {
  const element = svg('text', attributes);
  element.textContent = content;
  return element;
};

function obstacleShape({ type, x, y, w, h, towards }, name) {
  const group = svg('g', { class: 'obstacle' });
  if (type === 'dormer') {
    // A gable with its ridge, the tip towards the ridge of the roof.
    const upright = towards === TOP || towards === BOTTOM;
    const tip = Math.min(18, (upright ? h : w) / 3);
    const [a, b, c, d] = [x + 5, y + 5, x + w - 5, y + h - 5];
    const mx = (a + c) / 2;
    const my = (b + d) / 2;
    const path = {
      [TOP]: `M${a} ${d}V${b + tip}L${mx} ${b}L${c} ${b + tip}V${d}Z M${mx} ${b}V${d}`,
      [BOTTOM]: `M${a} ${b}V${d - tip}L${mx} ${d}L${c} ${d - tip}V${b}Z M${mx} ${b}V${d}`,
      [LEFT]: `M${c} ${b}H${a + tip}L${a} ${my}L${a + tip} ${d}H${c}Z M${a} ${my}H${c}`,
      [RIGHT]: `M${a} ${b}H${c - tip}L${c} ${my}L${c - tip} ${d}H${a}Z M${a} ${my}H${c}`,
    }[towards];
    group.append(svg('path', { d: path }));
  } else if (type === 'chimney') {
    const s = Math.min(w, h, 26) - 4;
    const [a, b] = [x + (w - s) / 2, y + (h - s) / 2];
    group.append(
      svg('rect', { x: a, y: b, width: s, height: s, rx: 2 }),
      svg('rect', { x: a + s / 4, y: b + s / 4, width: s / 2, height: s / 2, class: 'dark' }),
    );
  } else {
    group.append(
      svg('rect', { x: x + 4, y: y + 4, width: w - 8, height: h - 8, rx: 3 }),
      svg('path', { d: `M${x + w / 2} ${y + 4}V${y + h - 4}M${x + 4} ${y + h / 2}H${x + w - 4}` }),
    );
  }
  group.prepend(svg('title'));
  group.firstChild.textContent = name;
  return group;
}

export const PICTURE_STYLE = `
  svg.house { display: block; width: 100%; margin: 0 auto; overflow: visible; }
  svg.house text { fill: var(--primary-text-color); text-anchor: middle; font-variant-numeric: tabular-nums;
    pointer-events: none; user-select: none; -webkit-user-select: none; }
  svg.house .value { fill: var(--bs-on-panel); font-size: var(--value-size, ${TEXT}px); font-weight: 600; }
  svg.house .name { font-size: 11px; }
  svg.house .frame { fill: var(--bs-block); stroke: var(--bs-line); }
  svg.house .cell, svg.house .facade { cursor: pointer; outline: none; -webkit-tap-highlight-color: transparent; }
  svg.house .panel { fill: var(--bs-panel); transition: fill 0.15s; }
  svg.house .track { fill: var(--bs-on-panel); fill-opacity: 0.22; pointer-events: none; }
  svg.house .fill { fill: var(--bs-yield); pointer-events: none; }
  svg.house .hatch { display: none; pointer-events: none; }
  svg.house .hatch-line { stroke: #000; stroke-width: 2.6; stroke-opacity: 0.34; }
  svg.house .known .hatch { display: inline; }
  svg.house .mark { display: none; fill: var(--bs-on-panel); pointer-events: none; }
  svg.house .weak .mark { display: inline; }
  svg.house .bar { fill: var(--bs-rest); }
  svg.house .glow { fill: var(--bs-sun); pointer-events: none; }
  svg.house.guess .fill { opacity: 0.45; }
  svg.house .touch { fill: transparent; }
  svg.house .cell:active .panel { fill: var(--bs-press); }
  svg.house .facade:active .bar { fill: var(--bs-press); }
  @media (hover: hover) {
    svg.house .cell:hover .panel { fill: var(--bs-hover); }
    svg.house .facade:hover .bar { fill: var(--bs-hover); }
  }
  svg.house .cell:focus-visible .panel, svg.house .facade:focus-visible .bar {
    stroke: var(--primary-text-color); stroke-width: 2.5; }
  svg.house .obstacle { pointer-events: none; }
  svg.house .obstacle rect, svg.house .obstacle path { fill: none; stroke: var(--bs-panel); stroke-width: 2;
    stroke-linejoin: round; }
  svg.house .obstacle .dark { fill: var(--bs-panel); stroke: none; }
  svg.house.plain .value, svg.house.far .value { display: none; }
`;

/** Where the value of a whole surface stands: not under a chimney. */
function freeLine(cell, obstacles) {
  const middle = cell.x + cell.w / 2;
  const lines = [cell.y + cell.h / 2 - 2, cell.y + cell.h - 15, cell.y + 12];
  const covered = (y) =>
    obstacles.some((o) => Math.abs(o.x + o.w / 2 - middle) < o.w / 2 + 16 && Math.abs(o.y + o.h / 2 - y) < o.h / 2 + 8);
  return lines.find((y) => !covered(y)) ?? lines[0];
}

/**
 * The picture of one layout. Built once, then only its values change.
 *
 * `labels` draws what the editor needs: the names of the surfaces and the
 * labels of the panels in place of their values.
 */
export class Picture {
  constructor(layout, words, { margin = 0, labels = false, numbers = true, radius = 8 } = {}) {
    this.layout = layout;
    this.labels = labels;
    this.radius = radius;
    const { box } = layout;
    this.width = box.w + 2 * margin;
    this.cells = new Map();
    this.bars = new Map();
    this.blocks = new Map();
    this.root = svg('svg', {
      class: numbers ? 'house' : 'house plain',
      viewBox: [box.x - margin, box.y - margin, this.width, box.h + 2 * margin].join(' '),
      role: 'group',
      'aria-label': words('picture'),
      style: `max-width: ${Math.round(this.width * LARGEST)}px`,
    });
    this.root.append(
      svg('defs', {}, svg(
        'pattern', { id: 'hatch', width: 6, height: 6, patternUnits: 'userSpaceOnUse', patternTransform: 'rotate(45)' },
        svg('line', { class: 'hatch-line', y2: 6 }),
      )),
    );
    for (const block of layout.blocks) {
      const group = this.block(block, words);
      this.blocks.set(block.surface.id, group);
      this.root.append(group);
    }
    for (const bar of layout.bars) this.root.append(this.facade(bar));
  }

  facade({ facade, x, y, w, h }) {
    const element = svg(
      'g', { class: 'facade', tabindex: 0, role: 'button', 'aria-haspopup': 'dialog' },
      svg('rect', { class: 'touch', x: x - REACH, y: y - REACH, width: w + 2 * REACH, height: h + 2 * REACH }),
      svg('rect', { class: 'bar', x, y, width: w, height: h, rx: Math.min(w, h) / 2 }),
      svg('rect', { class: 'glow', x, y, width: w, height: h, rx: Math.min(w, h) / 2, opacity: 0 }),
    );
    element.dataset.facade = facade.id;
    this.bars.set(facade.id, element);
    return element;
  }

  block(block, words) {
    const group = svg('g', { class: 'block', transform: `translate(${block.x} ${block.y})` });
    group.append(svg('rect', { class: 'frame', width: block.w, height: block.h, rx: this.radius + 2 }));
    if (this.labels) group.append(text(block.surface.name, { class: 'name', x: block.w / 2, y: 12.5 }));
    const obstacles = block.obstacles.map((o) => {
      const shape = obstacleShape({ ...o, towards: block.ridge }, words(o.type));
      shape.dataset.obstacle = o.index;
      return shape;
    });
    // Behind the panels, but on the one field of a surface without panels.
    const whole = !block.surface.panels.length;
    if (!whole) group.append(...obstacles);
    for (const cell of block.cells) {
      const element = this.cell(cell, block);
      element.dataset.cell = cellKey(block.surface.id, cell.label);
      group.append(element);
    }
    if (whole) group.append(...obstacles);
    return group;
  }

  cell(cell, block) {
    const { x, y, w, h, label } = cell;
    const shape = { x, y, width: w, height: h, rx: this.radius };
    const middle = x + w / 2;
    const line = label ? y + h / 2 - 2 : freeLine(cell, block.obstacles);
    const value = text(this.labels && label ? shortLabel(label, w) : '', {
      class: 'value', x: middle, y: (this.labels ? y + h / 2 : line) + 5,
    });
    const bar = { x: x + 5, y: y + h - 7, width: w - 10, height: 3.5, rx: 1.75 };
    const fill = svg('rect', { ...bar, class: 'fill', width: 0 });
    const element = svg(
      'g', { class: 'cell', tabindex: 0, role: 'button' },
      svg('rect', { class: 'panel', ...shape }),
      svg('rect', { class: 'hatch', ...shape, fill: 'url(#hatch)' }),
      svg('rect', { ...bar, class: 'track' }),
      fill,
      // Not only a colour: a corner that points down, seen by everybody.
      svg('path', { class: 'mark', d: `M${x + w - 10} ${y + 3}h7l-3.5 5z` }),
      value,
    );
    if (label) {
      element.prepend(svg('title'));
      element.firstChild.textContent = label;
      if (this.labels && label.length > 5) value.classList.add('long');
    }
    if (!this.labels) element.setAttribute('aria-haspopup', 'dialog');
    this.cells.set(cellKey(block.surface.id, label), { element, value, fill, room: w - 10 });
    return element;
  }

  /** `values`: cell key -> { text, share, state, label }. */
  setCells(values) {
    for (const [key, cell] of this.cells) {
      const v = values.get(key);
      if (!v) continue;
      if (cell.value.textContent !== v.text) cell.value.textContent = v.text;
      const share = Math.min(1, Math.max(0, v.share ?? 0));
      // As wide as it is high at the least: a little is not nothing.
      cell.fill.setAttribute('width', share > 0 ? Math.max(3.5, cell.room * share) : 0);
      cell.element.classList.toggle('known', v.state === 'known');
      cell.element.classList.toggle('weak', v.state === 'weak');
      cell.element.setAttribute('aria-label', v.label);
    }
  }

  /** `strength` of the sun on a facade, 0 to 1. */
  setBar(id, strength, label) {
    const bar = this.bars.get(id);
    bar?.lastChild.setAttribute('opacity', strength.toFixed(2));
    bar?.setAttribute('aria-label', label);
  }

  /** Keep the numbers readable when the picture is drawn small, or drop them. */
  fit(width) {
    if (!width || this.labels) return;
    const scale = Math.min(LARGEST, width / this.width);
    const narrow = Math.min(...[...this.cells.values()].map((c) => c.room), 32);
    const size = Math.min(Math.max(TEXT, READABLE / scale), narrow / 1.75);
    this.root.style.setProperty('--value-size', `${size.toFixed(1)}px`);
    this.root.classList.toggle('far', size * scale < SMALLEST);
  }
}

export const cellKey = (surface, label) => JSON.stringify([surface, label]);
