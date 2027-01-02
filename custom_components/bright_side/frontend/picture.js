// Draws a layout as SVG and keeps it up to date. Texts are set with
// textContent: names and states are not trusted markup.

import { BOTTOM, LEFT, RIGHT, TOP, shortLabel } from './layout.js';

const NS = 'http://www.w3.org/2000/svg';
// Units around the facades a finger may miss them by.
const REACH = 9;
// The same in the editor, where a bar has others beside it but nothing outside.
const OUTWARD = 14;
// Largest scale, so that a house of four panels does not fill the screen.
const LARGEST = 1.3;
// Text of a panel: in units of the drawing, and in pixels at the least.
const TEXT = 14;
const READABLE = 11;
const SMALLEST = 8.5;
// The number of a panel and the name of a surface on the page: size in units,
// pixels at the least, and the largest size there is room for. A number that
// would come out under `smallest` pixels even then is left out.
const ID = { size: 10.5, readable: 9, largest: 13, smallest: 6 };
const TITLE = { size: 11, readable: 10, largest: 14 };
// Names along the facades: their usual and largest size, and the width of a
// letter of size 1.
const NAME = 12;
const LARGEST_NAME = 17;
const LETTER = 0.56;
// The sign of a shade, 24 units wide: that of its tab on the page.
const SHADE = 'M3,3H18V18H3V3M19,19H21V21H19V19M19,16H21V18H19V16M19,13H21V15H19V13M19,10H21V12H19V10M19,7H21V9H19V7M16,19H18V21H16V19M13,19H15V21H13V19M10,19H12V21H10V19M7,19H9V21H7V19Z';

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

/** A short reference beside a plain statement, on the same line (ADR-0002). */
export const quip = (textContent) => html('span', { className: 'quip', textContent });

/** `element` with a quip behind what it says; as it is without one. */
export function quipped(element, said) {
  if (said) element.append(' ', quip(said));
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
  svg.house .title { font-size: var(--title-size, ${TITLE.size}px); }
  svg.house .id { fill: var(--bs-on-panel); font-size: var(--id-size, ${ID.size}px); }
  svg.house .unknown .id { fill: var(--primary-text-color); }
  svg.house.unnumbered .id { display: none; }
  svg.house .frame { fill: var(--bs-block); stroke: var(--bs-line); }
  svg.house .cell, svg.house .facade { cursor: pointer; outline: none; -webkit-tap-highlight-color: transparent; }
  svg.house .panel { fill: var(--bs-panel); transition: fill 0.15s; }
  svg.house .track { fill: var(--bs-on-panel); fill-opacity: 0.22; pointer-events: none; }
  svg.house .fill { fill: var(--bs-yield); pointer-events: none; }
  svg.house .hatch { display: none; pointer-events: none; }
  svg.house .hatch-line { stroke: var(--bs-on-panel); stroke-width: 2; stroke-opacity: 0.38; }
  /* Nobody knows: hatched, and never empty. */
  svg.house :is(.unknown .hatch, .facade.unknown .hatch) { display: inline; }
  svg.house .unknown :is(.panel, .bar) { fill: color-mix(in srgb, var(--bs-panel) 55%, transparent); }
  svg.house .unknown .track { display: none; }
  /* In a shade that is known: darker, with the sign of the shade. */
  svg.house .known .panel { fill: var(--bs-shaded); }
  svg.house :is(.mark, .shaded) { display: none; pointer-events: none; }
  svg.house .shaded { fill: var(--bs-on-panel); }
  svg.house .known .shaded { display: inline; }
  svg.house .mark { fill: var(--bs-notice); stroke: var(--bs-on-panel); stroke-width: 0.8; stroke-linejoin: round; }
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
    stroke: var(--primary-text-color); stroke-width: 2; }
  svg.house .along { font-size: var(--name-size, ${NAME}px); dominant-baseline: central; }
  svg.house .obstacle { pointer-events: none; }
  svg.house .obstacle rect, svg.house .obstacle path { fill: none; stroke: var(--bs-panel); stroke-width: 2;
    stroke-linejoin: round; }
  svg.house .obstacle .dark { fill: var(--bs-panel); stroke: none; }
  svg.house.plain .value, svg.house.far .value { display: none; }
  /* Found from a list: the others step back, and it has a rim of its own. */
  svg.house .cell { transition: opacity 0.15s; }
  svg.house.spotting .cell:not(.spot) { opacity: 0.35; }
  svg.house .cell.spot .panel { stroke: var(--bs-yield); stroke-width: 3; }
  /* Scrolled to, it stays clear of the header and of the tabs at the bottom. */
  svg.house .cell { scroll-margin: 80px 0; }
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
 * `labels` draws what the editor needs: the names of surfaces and facades, the
 * places for new facades, and the labels of the panels in place of their values.
 * `ids` is for the page: names of surfaces, and the label above every value.
 * `largest` is the scale the picture may be drawn at.
 */
export class Picture {
  constructor(layout, words, { margin = 0, labels = false, numbers = true, radius = 8, ids = false, largest = LARGEST } = {}) {
    this.layout = layout;
    this.labels = labels;
    this.radius = radius;
    this.ids = ids;
    this.largest = largest;
    this.numbered = [];
    this.titles = [];
    const { box } = layout;
    this.width = box.w + 2 * margin;
    this.cells = new Map();
    this.bars = new Map();
    this.spots = new Map();
    this.along = [];
    this.blocks = new Map();
    this.root = svg('svg', {
      class: numbers ? 'house' : 'house plain',
      viewBox: [box.x - margin, box.y - margin, this.width, box.h + 2 * margin].join(' '),
      role: 'group',
      'aria-label': words('picture'),
      style: `max-width: ${Math.round(this.width * largest)}px`,
    });
    this.root.append(
      svg('defs', {}, svg(
        'pattern', { id: 'hatch', width: 6, height: 6, patternUnits: 'userSpaceOnUse', patternTransform: 'rotate(45)' },
        svg('line', { class: 'hatch-line', y2: 6 }),
      )),
    );
    const blocks = layout.blocks.map((block) => {
      const group = this.block(block, words);
      this.blocks.set(block.surface.id, group);
      return group;
    });
    const bars = [...layout.bars.map((bar) => this.facade(bar, words)), ...layout.spots.map((spot) => this.spot(spot, words))];
    // A surface that was moved over a bar has to stay within reach in the editor.
    this.root.append(...(labels ? [...bars, ...blocks] : [...blocks, ...bars]));
    if (labels) this.write(NAME);
  }

  facade(bar, words) {
    const { facade, hidden, x, y, w, h } = bar;
    const shape = { x, y, width: w, height: h, rx: Math.min(w, h) / 2 };
    const element = svg(
      'g', { class: hidden ? 'facade off' : 'facade', tabindex: 0, role: 'button', 'aria-haspopup': this.labels ? null : 'dialog' },
      this.touch(bar),
      svg('rect', { class: 'bar', ...shape }),
      svg('rect', { class: 'hatch', ...shape, fill: 'url(#hatch)' }),
      svg('rect', { class: 'glow', ...shape, opacity: 0 }),
    );
    if (this.labels) element.append(this.name(bar, [...(hidden ? [`${facade.name} (${words('hidden')})`] : []), facade.name]));
    element.dataset.facade = facade.id;
    this.bars.set(facade.id, element);
    return element;
  }

  /** A side of the house without a facade: room for one. */
  spot(spot, words) {
    const { side, x, y, w, h } = spot;
    const element = svg(
      'g', { class: 'facade spot' },
      this.touch(spot),
      svg('rect', { class: 'bar', x, y, width: w, height: h, rx: Math.min(w, h) / 2 }),
      this.name(spot, [`+ ${words('addFacade')}`, '+']),
    );
    this.spots.set(side, element);
    return element;
  }

  /** What a finger may hit: in the editor only outwards, over nothing else. */
  touch({ side, x, y, w, h }) {
    const on = (...sides) => (!this.labels ? REACH : sides.includes(side) ? OUTWARD : 0);
    return svg('rect', {
      class: 'touch', x: x - on(LEFT), y: y - on(TOP), width: w + on(LEFT) + on(RIGHT), height: h + on(TOP) + on(BOTTOM),
    });
  }

  /** A name along a bar, the first of `choices` that fits. */
  name({ side, x, y, w, h }, choices) {
    const [cx, cy] = [x + w / 2, y + h / 2];
    const turn = { [LEFT]: -90, [RIGHT]: 90 }[side];
    const element = text('', { class: 'along', x: cx, y: cy, transform: turn ? `rotate(${turn} ${cx} ${cy})` : null });
    this.along.push({ element, room: Math.max(w, h) - Math.min(w, h), choices });
    return element;
  }

  write(size) {
    this.root.style.setProperty('--name-size', `${size.toFixed(1)}px`);
    for (const { element, room, choices } of this.along) {
      const letters = Math.max(1, Math.floor(room / (size * LETTER)));
      element.textContent = choices.find((c) => c.length <= letters) ?? `${choices.at(-1).slice(0, letters - 1)}…`;
    }
  }

  block(block, words) {
    const group = svg('g', { class: 'block', transform: `translate(${block.x} ${block.y})` });
    group.append(svg('rect', { class: 'frame', width: block.w, height: block.h, rx: this.radius + 2 }));
    if (this.labels) group.append(text(block.surface.name, { class: 'name', x: block.w / 2, y: 12.5 }));
    if (this.ids) {
      const title = text(block.surface.name, { class: 'title', x: block.w / 2, y: 12.5 });
      this.titles.push({ element: title, name: block.surface.name, room: block.w - 4 });
      group.append(title);
    }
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
    const numbered = this.ids && Boolean(label);
    const value = text(this.labels && label ? shortLabel(label, w) : '', {
      class: 'value', x: middle, y: numbered ? y + h - 11 : (this.labels ? y + h / 2 : line) + 5,
    });
    const bar = { x: x + 5, y: y + h - 7, width: w - 10, height: 3.5, rx: 1.75 };
    const fill = svg('rect', { ...bar, class: 'fill', width: 0 });
    const element = svg(
      'g', { class: 'cell', tabindex: 0, role: 'button' },
      svg('rect', { class: 'panel', ...shape }),
      svg('rect', { class: 'hatch', ...shape, fill: 'url(#hatch)' }),
      svg('rect', { ...bar, class: 'track' }),
      fill,
      // Not only a colour: a corner that points down, or the sign of the shade.
      svg('path', { class: 'mark', d: `M${x + w - 11.5} ${y + 2.5}h9l-4.5 6.5z` }),
      svg('path', { class: 'shaded', d: SHADE, transform: `translate(${x + w - 12} ${y + 1.5}) scale(0.45)` }),
      value,
    );
    if (numbered) {
      // Below the corner, so that a long one does not run into it.
      const id = text(shortLabel(label, w), { class: 'id', x: middle, y: y + 19 });
      this.numbered.push({ element: id, label, room: w - 4 });
      element.append(id);
    }
    if (label) {
      element.prepend(svg('title'));
      element.firstChild.textContent = label;
      if (this.labels && label.length > 5) value.classList.add('long');
    }
    if (!this.labels) element.setAttribute('aria-haspopup', 'dialog');
    this.cells.set(cellKey(block.surface.id, label), { element, value, fill, room: w - 10 });
    return element;
  }

  /** `values`: cell key -> { text, share, state: 'known', 'weak' or 'unknown', label }. */
  setCells(values) {
    for (const [key, cell] of this.cells) {
      const v = values.get(key);
      if (!v) continue;
      if (cell.value.textContent !== v.text) cell.value.textContent = v.text;
      const share = Math.min(1, Math.max(0, v.share ?? 0));
      // As wide as it is high at the least: a little is not nothing.
      cell.fill.setAttribute('width', share > 0 ? Math.max(3.5, cell.room * share) : 0);
      for (const state of ['known', 'weak', 'unknown']) cell.element.classList.toggle(state, v.state === state);
      cell.element.setAttribute('aria-label', v.label);
    }
  }

  /** Numbers and names of the page, as large as the drawing asks for. */
  writeIds(scale) {
    const sizeOf = ({ size, readable, largest }) => Math.min(Math.max(size, readable / scale), largest);
    const [id, title] = [sizeOf(ID), sizeOf(TITLE)];
    this.root.style.setProperty('--id-size', `${id.toFixed(1)}px`);
    this.root.style.setProperty('--title-size', `${title.toFixed(1)}px`);
    this.root.classList.toggle('unnumbered', id * scale < ID.smallest);
    for (const { element, label, room } of this.numbered) element.textContent = shortLabel(label, (room * 6.6) / (id * LETTER));
    for (const { element, name, room } of this.titles) {
      const letters = Math.max(2, Math.floor(room / (title * LETTER)));
      element.textContent = name.length > letters ? `${name.slice(0, letters - 1)}…` : name;
      // Counted letters are a guess: a name of wide ones is measured.
      for (let keep = element.textContent.length - 2; keep > 0 && element.getComputedTextLength?.() > room; keep--) {
        element.textContent = `${name.slice(0, keep)}…`;
      }
    }
  }

  /** Light up one panel and let the others step back; without one, none does. */
  lightUp(key) {
    this.root.classList.toggle('spotting', this.cells.has(key));
    for (const [own, { element }] of this.cells) element.classList.toggle('spot', own === key);
  }

  /** `strength` of the sun on a facade, 0 to 1, null when nobody knows. */
  setBar(id, strength, label) {
    const bar = this.bars.get(id);
    bar?.classList.toggle('unknown', strength === null);
    bar?.lastChild.setAttribute('opacity', (strength ?? 0).toFixed(2));
    bar?.setAttribute('aria-label', label);
  }

  /** Keep the numbers readable when the picture is drawn small, or drop them. */
  fit(width) {
    if (!width) return;
    const scale = Math.min(this.largest, width / this.width);
    if (this.ids) this.writeIds(scale);
    if (this.labels) return void this.write(Math.min(Math.max(NAME, READABLE / scale), LARGEST_NAME));
    const narrow = Math.min(...[...this.cells.values()].map((c) => c.room), 32);
    const size = Math.min(Math.max(TEXT, READABLE / scale), narrow / 1.75);
    this.root.style.setProperty('--value-size', `${size.toFixed(1)}px`);
    this.root.classList.toggle('far', size * scale < SMALLEST);
  }
}

export const cellKey = (surface, label) => JSON.stringify([surface, label]);
/** The ID of the surface a cell is on. */
export const surfaceOf = (key) => JSON.parse(key)[0];
