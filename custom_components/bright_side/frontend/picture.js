// Draws a layout as SVG and keeps it up to date. Texts are set with
// textContent: names and states are not trusted markup.

import { EAST, NORTH, SOUTH, WEST, onEdge, shortLabel } from './layout.js';

const NS = 'http://www.w3.org/2000/svg';
const MARGIN = 30;
const SUN = 9;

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

const text = (content, attributes) => {
  const element = svg('text', attributes);
  element.textContent = content;
  return element;
};

/**
 * Mixed into the background of the card, so it fits light and dark themes.
 * With more than 45 % the text of a dark theme falls below a contrast of 4.5.
 */
export const tint = (share) =>
  `color-mix(in srgb, var(--energy-solar-color, #ff9800) ${Math.round(share * 45)}%, var(--card-background-color, #fff))`;

function obstacleShape({ type, x, y, w, h, towards }, name) {
  const group = svg('g', { class: 'obstacle' });
  if (type === 'dormer') {
    // A gable with its ridge, the tip towards the ridge of the roof.
    const upright = towards === NORTH || towards === SOUTH;
    const tip = Math.min(14, (upright ? h : w) / 3);
    const [a, b, c, d] = [x + 2, y + 2, x + w - 2, y + h - 2];
    const mx = (a + c) / 2;
    const my = (b + d) / 2;
    const path = {
      [NORTH]: `M${a} ${d}V${b + tip}L${mx} ${b}L${c} ${b + tip}V${d}Z M${mx} ${b}V${d}`,
      [SOUTH]: `M${a} ${b}V${d - tip}L${mx} ${d}L${c} ${d - tip}V${b}Z M${mx} ${b}V${d}`,
      [WEST]: `M${c} ${b}H${a + tip}L${a} ${my}L${a + tip} ${d}H${c}Z M${a} ${my}H${c}`,
      [EAST]: `M${a} ${b}H${c - tip}L${c} ${my}L${c - tip} ${d}H${a}Z M${a} ${my}H${c}`,
    }[towards];
    group.append(svg('path', { d: path }));
  } else if (type === 'chimney') {
    const s = Math.min(w, h, 24) - 4;
    const [a, b] = [x + (w - s) / 2, y + (h - s) / 2];
    group.append(
      svg('rect', { x: a, y: b, width: s, height: s, rx: 1 }),
      svg('rect', { x: a + s / 4, y: b + s / 4, width: s / 2, height: s / 2, class: 'dark' }),
    );
  } else {
    group.append(
      svg('rect', { x: x + 3, y: y + 3, width: w - 6, height: h - 6, rx: 2 }),
      svg('path', { d: `M${x + w / 2} ${y + 3}V${y + h - 3}M${x + 3} ${y + h / 2}H${x + w - 3}` }),
    );
  }
  if (w >= name.length * 5.5 && h >= 26 && type !== 'chimney') {
    group.append(text(name, { x: x + w / 2, y: y + h / 2 + 5, class: 'small halo' }));
  }
  group.prepend(svg('title'));
  group.firstChild.textContent = name;
  return group;
}

export const PICTURE_STYLE = `
  svg.house { display: block; width: 100%; max-height: 70vh; margin: 0 auto; }
  svg.house text { fill: var(--primary-text-color); font-size: 12.5px; text-anchor: middle;
    font-variant-numeric: tabular-nums; pointer-events: none; user-select: none; -webkit-user-select: none; }
  svg.house .small { font-size: 11px; fill: var(--secondary-text-color); }
  svg.house .number { font-size: 10px; }
  svg.house .halo { paint-order: stroke; stroke: var(--card-background-color, #fff); stroke-width: 4px; }
  svg.house .frame, svg.house .outline { fill: none; stroke: var(--divider-color); }
  svg.house .bar { stroke: var(--divider-color); }
  svg.house .cell rect { stroke: var(--divider-color); }
  svg.house .cell { cursor: pointer; outline: none; }
  svg.house .weak rect { stroke: var(--primary-color); stroke-width: 2; stroke-dasharray: 4 3; }
  svg.house .chosen rect, svg.house .cell:focus-visible rect { stroke: var(--primary-text-color);
    stroke-width: 2.5; stroke-dasharray: none; }
  svg.house .obstacle { pointer-events: none; }
  svg.house .obstacle rect, svg.house .obstacle path { fill: var(--secondary-background-color, #eee);
    stroke: var(--secondary-text-color); stroke-width: 1; }
  svg.house .obstacle .dark { fill: var(--secondary-text-color); }
  svg.house .north { fill: none; stroke: var(--secondary-text-color); stroke-width: 1.5; stroke-linejoin: round; }
  /* On a small screen the numbers would be too small to read. */
  svg.house.far .number { display: none; }
  svg.house.far .value { font-size: 16px; }
`;

/** The picture of one layout. Built once, then only its values change. */
/** Where the value of a whole surface stands: not under a chimney. */
function freeLine(cell, obstacles) {
  const middle = cell.x + cell.w / 2;
  const lines = [cell.y + cell.h / 2, cell.y + cell.h - 12, cell.y + 12];
  const covered = (y) =>
    obstacles.some((o) => Math.abs(o.x + o.w / 2 - middle) < o.w / 2 + 16 && Math.abs(o.y + o.h / 2 - y) < o.h / 2 + 8);
  return lines.find((y) => !covered(y)) ?? lines[0];
}

export class Picture {
  constructor(layout, words, margin = MARGIN) {
    this.layout = layout;
    this.margin = margin;
    const { box } = layout;
    this.cells = new Map();
    this.bars = new Map();
    this.blocks = new Map();
    this.root = svg('svg', {
      class: 'house',
      viewBox: [box.x - this.margin, box.y - this.margin, box.w + 2 * this.margin, box.h + 2 * this.margin].join(' '),
      role: 'group',
      'aria-label': words('picture'),
      // A house of four panels would otherwise fill the screen.
      style: `max-width: ${Math.min(620, Math.round((box.w + 2 * this.margin) * 1.5))}px`,
    });
    this.sun = svg('g', { 'aria-hidden': 'true' });
    this.root.append(this.compass(words('north')), this.sun);
    for (const bar of layout.bars) {
      const rect = svg('rect', {
        class: 'bar', x: bar.x, y: bar.y, width: bar.w, height: bar.h, rx: 3,
      });
      this.bars.set(bar.facade.id, rect);
      this.root.append(rect);
    }
    for (const block of layout.blocks) {
      const group = this.block(block, words);
      this.blocks.set(block.surface.id, group);
      this.root.append(group);
    }
  }

  compass(label) {
    const { box, turn } = this.layout;
    const x = box.x - this.margin + 22;
    const y = box.y - this.margin + 24;
    const a = (-turn * Math.PI) / 180;
    return svg(
      'g',
      { 'aria-hidden': 'true' },
      svg('path', { class: 'north', d: 'M0 7V-7M-3.5 -3L0 -7L3.5 -3', transform: `translate(${x} ${y}) rotate(${-turn})` }),
      text(label, { class: 'small', x: x + 14 * Math.sin(a), y: y - 14 * Math.cos(a) + 3 }),
    );
  }

  block(block, words) {
    const group = svg('g', { class: 'block', transform: `translate(${block.x} ${block.y})` });
    group.append(
      svg('rect', { class: 'frame', width: block.w, height: block.h, rx: 5 }),
      text(block.surface.name, { class: 'small name', x: block.w / 2, y: 12.5 }),
    );
    const obstacles = block.obstacles.map((o) => {
      const shape = obstacleShape({ ...o, towards: block.ridge }, words(o.type));
      shape.dataset.obstacle = o.index;
      return shape;
    });
    // Behind the panels, but on the one field of a surface without panels.
    const whole = !block.surface.panels.length;
    if (!whole) group.append(...obstacles);
    for (const cell of block.cells) {
      const middle = cell.x + cell.w / 2;
      const rect = svg('rect', { x: cell.x, y: cell.y, width: cell.w, height: cell.h, rx: 3 });
      const value = text('', {
        class: 'value',
        x: middle,
        y: cell.label ? cell.y + cell.h * 0.5 + 10.5 : freeLine(cell, block.obstacles) + 5,
      });
      const element = svg('g', { class: 'cell', tabindex: 0, role: 'button' }, rect, value);
      if (cell.label) {
        const name = text(shortLabel(cell.label, cell.w), { class: 'number', x: middle, y: cell.y + cell.h * 0.5 - 3 });
        if (cell.label.length > 5) name.classList.add('long');
        const full = svg('title');
        full.textContent = cell.label;
        element.append(full, name);
      }
      element.dataset.cell = cellKey(block.surface.id, cell.label);
      this.cells.set(element.dataset.cell, { element, rect, value });
      group.append(element);
    }
    if (whole) group.append(...obstacles);
    return group;
  }

  /** `values`: cell key -> { text, share, weak, chosen, label }. */
  setCells(values) {
    for (const [key, cell] of this.cells) {
      const v = values.get(key);
      if (!v) continue;
      if (cell.value.textContent !== v.text) cell.value.textContent = v.text;
      cell.rect.style.fill = tint(Math.min(1, Math.max(0, v.share ?? 0)));
      cell.element.classList.toggle('weak', Boolean(v.weak));
      cell.element.classList.toggle('chosen', Boolean(v.chosen));
      cell.element.setAttribute('aria-label', v.label);
      cell.element.setAttribute('aria-pressed', String(Boolean(v.chosen)));
    }
  }

  setBar(id, share) {
    const bar = this.bars.get(id);
    if (bar) bar.style.fill = tint(Math.min(1, Math.max(0, share)));
  }

  /** The sun on the edge of the picture, with a ray towards the house. */
  setSun(sun, shining) {
    this.sun.replaceChildren();
    if (!sun || sun.elevation <= 0) return;
    const { box, turn } = this.layout;
    const at = onEdge(box, sun.azimuth, turn, this.margin - SUN - 3);
    const color = shining ? 'var(--energy-solar-color, #ff9800)' : 'var(--secondary-text-color)';
    this.sun.append(
      svg('circle', { cx: at.x, cy: at.y, r: SUN, fill: shining ? color : 'none', stroke: color, 'stroke-width': 2 }),
    );
    if (!shining) return;
    const dx = box.x + box.w / 2 - at.x;
    const dy = box.y + box.h / 2 - at.y;
    const length = Math.hypot(dx, dy) || 1;
    const from = SUN + 3;
    const to = SUN + 9;
    this.sun.append(
      svg('path', {
        d: `M${at.x + (dx / length) * from} ${at.y + (dy / length) * from}L${at.x + (dx / length) * to} ${at.y + (dy / length) * to}`,
        stroke: color, 'stroke-width': 3, 'stroke-linecap': 'round',
      }),
    );
  }

  /** Drop the numbers when the picture is drawn too small to read them. */
  fit(width) {
    const { box } = this.layout;
    this.root.classList.toggle('far', width > 0 && width / (box.w + 2 * this.margin) < 0.72);
  }
}

export const cellKey = (surface, label) => JSON.stringify([surface, label]);
