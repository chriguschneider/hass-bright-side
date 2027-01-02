// The house of the page by surfaces: one field for each, with its name, its
// energy of today and a bar. Single panels are under Solar. A card on a
// dashboard draws every panel (picture.js).

import { layoutOf } from './layout.js';
import { cellKey, Picture, svg, text } from './picture.js';

// For how many letters of its name a field has room, whatever its panels need. More
// would make the whole house smaller on a phone; what does not fit is cut.
const LETTERS = { least: 10, most: 12 };
// Sizes of the texts in pixels: the one wanted, the one all fields are brought
// down to so that they look alike, and the least before something is left out.
const NAME = { size: 15, even: 11, least: 9 };
const VALUE = { size: 22, even: 14, least: 9 };
// Below these a name is cut, and a value goes without its unit.
const CUT = 10;
const BARE = 10;
// Of a line of text this much is above its baseline, in font sizes, and the rest
// of its size below.
const ABOVE = 0.8;
// The number in the corner, in pixels: its size, what is free beside and above it,
// and how much larger than that the corner is, which is a triangle.
const COUNT = { size: 12, free: 4, more: 4 };
const SMALL_COUNT = { size: 10, free: 2.5, more: 2.5 };
const FIGURE = 0.6;

export const SURFACES_STYLE = `
  svg.house .field text { fill: var(--bs-on-panel); }
  svg.house .field .sum { font-weight: 600; }
  svg.house .field.unknown :is(.called, .sum) { fill: var(--primary-text-color); }
  /* Where somebody moved one over another, both have an edge. */
  svg.house .field .panel { stroke: var(--ha-card-background, var(--card-background-color, #fff)); stroke-width: 1; }
  svg.house .field.barless :is(.track, .fill) { display: none; }
  svg.house .field .corner { fill: var(--bs-notice); pointer-events: none; }
  svg.house .field .count { fill: #212121; font-weight: 600; }
  svg.house .field:not(.listed) :is(.corner, .count) { display: none; }
`;

const between = (least, value, most) => Math.min(Math.max(least, value), most);

const overlap = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

/** The layout of the house for its surfaces: that of the panels, with room for the texts also where there is one panel. */
export function layoutOfSurfaces(plant, config, options) {
  const layout = (letters) => layoutOf(plant, config, { ...options, numbered: true, letters });
  const wide = layout(LETTERS);
  // Somebody may have moved a small surface close to another one.
  const clear = wide.blocks.every((a, i) => wide.blocks.slice(i + 1).every((b) => !overlap(a, b)));
  return clear ? wide : layout({ ...LETTERS, least: 0 });
}

/** About how wide a text is, in font sizes, rather too wide than too narrow. */
export const widthOf = (said) => [...said].reduce((sum, c) => sum + (
  /[.,:;'’|!ijl\s]/.test(c) ? 0.3 : /[frt()-]/.test(c) ? 0.4 : /[mwMW@%…]/.test(c) ? 0.95 : /\p{Lu}/u.test(c) ? 0.72 : FIGURE), 0);

/** `said` cut to the letters there is room for; nothing when not even two are left. */
function cut(said, room) {
  if (widthOf(said) <= room) return said;
  const letters = [...said];
  while (letters.length > 1 && widthOf(`${letters.join('')}…`) > room) letters.pop();
  return letters.length > 1 ? `${letters.join('').trimEnd()}…` : '';
}

/** What a field has room for: its edges, and the height of its two lines. */
function roomOf({ w, h, count }, scale) {
  const [width, height] = [w * scale, h * scale];
  const bar = { h: between(2.5, height * 0.06, 5), side: between(3, width * 0.06, 12) };
  bar.y = height - between(2, height * 0.08, 10) - bar.h;
  const top = between(2, height * 0.06, 8);
  const gap = between(1, height * 0.03, 5);
  const free = bar.y - between(1, height * 0.04, 4) - top;
  let name = between(NAME.least, ((free - gap) * NAME.size) / (NAME.size + VALUE.size), NAME.size);
  let value = Math.min(VALUE.size, free - gap - name);
  // Too low for both: the energy stays, the name is in the label.
  if (value < VALUE.least) [name, value] = [0, Math.min(VALUE.size, free)];
  const written = height < 56 || width < 90 ? SMALL_COUNT : COUNT;
  const corner = !count ? null : { ...written, side: 2 * written.free + written.more + (FIGURE * String(count).length + ABOVE) * written.size };
  return { width, height, bar, top, gap, free, name, value, corner };
}

/** Where the two lines of a field begin, and how far to the sides they may go. */
function linesOf({ width, top, gap, free, corner }, name, value) {
  const first = top + (free - name - (name ? gap : 0) - value) / 2;
  const side = between(2, width * 0.04, 8);
  const line = (at) => ({ at, left: side, right: width - Math.max(side, corner ? corner.side - at + 1 : 0) });
  return { name: line(first), value: line(first + name + (name ? gap : 0)) };
}

/** The texts of a field and their sizes, with `high` pixels for its name. */
function textsOf(field, room, high) {
  const lines = linesOf(room, high, room.value);
  const wide = ({ left, right }) => Math.max(0, right - left);
  const fits = (said, size, line) => Math.min(size, wide(line) / Math.max(widthOf(said), FIGURE));
  const whole = `${field.value}${field.unit}`;
  const bare = fits(whole, room.value, lines.value) < Math.min(BARE, room.value);
  const said = bare ? field.value : whole;
  const size = Math.max(fits(field.name, high, lines.name), Math.min(CUT, high));
  const name = high ? cut(field.name, wide(lines.name) / size) : '';
  // Without its name the energy moves up, where the corner may leave less room.
  if (high && !name) return textsOf(field, room, 0);
  return { room, name: { text: name, size }, value: { text: said, size: fits(said, room.value, lines.value) } };
}

/**
 * Where everything stands in fields of `{ w, h, name, value, unit, count }`, `w`
 * and `h` in units of the drawing and `scale` in pixels per unit. The answer is
 * in pixels from the upper left of each field:
 * `{ bar, corner, name: { text, size, x, y, left, right }, value: the same }`.
 * Nothing in it overlaps or leaves its field (tests/surfaces.test.js).
 */
export function placesIn(fields, scale) {
  const sized = fields.map((field) => {
    const room = roomOf(field, scale);
    return textsOf(field, room, room.name);
  });
  const even = (what, { even: least }) => Math.max(least, Math.min(...sized.map((s) => s[what]).filter((t) => t.text).map((t) => t.size)));
  const [names, values] = [even('name', NAME), even('value', VALUE)];
  return sized.map(({ room, name, value }) => {
    const [a, b] = [name.text ? Math.min(name.size, names) : 0, Math.min(value.size, values)];
    const lines = linesOf(room, a, b);
    const put = (said, size, { at, left, right }) => ({
      text: said, size, left, right, y: at + ABOVE * size, x: Math.min(room.width / 2, right - (widthOf(said) * size) / 2),
    });
    return { bar: room.bar, corner: room.corner, name: put(name.text, a, lines.name), value: put(value.text, b, lines.value) };
  });
}

/** The keys of the panels of a surface, or that of the surface as a whole. */
const keysOf = ({ id, panels }) => (panels.length ? panels.map((p) => cellKey(id, p.label)) : [cellKey(id, null)]);

/** The picture of a layout with one link per surface in place of its panels. */
export class SurfacePicture extends Picture {
  // Pixels per unit of the drawing.
  scale = 1;

  /** Every field leads to `href`; `follow` takes the click. */
  constructor(layout, words, { href, follow, ...options } = {}) {
    super(layout, words, options);
    this.fields = new Map(layout.blocks.map((block) => {
      const field = this.fill(block, this.blocks.get(block.surface.id));
      field.element.setAttribute('href', href);
      field.element.addEventListener('click', follow);
      // Lit and scrolled to by any of its panels.
      for (const key of keysOf(block.surface)) this.cells.set(key, { element: field.element });
      return [block.surface.id, field];
    }));
    // A surface that was moved over a facade would have it across its texts.
    this.root.append(...this.blocks.values());
  }

  /** Called while the picture is built; what is in it comes after that. */
  block({ surface, x, y }) {
    const element = svg('a', { class: 'cell field', transform: `translate(${x} ${y})` });
    element.dataset.surface = surface.id;
    return element;
  }

  fill({ surface, w, h }, element) {
    const shape = { width: w, height: h, rx: this.radius + 2 };
    const parts = {
      title: svg('title'),
      track: svg('rect', { class: 'track' }),
      fill: svg('rect', { class: 'fill' }),
      corner: svg('path', { class: 'corner' }),
      count: text('', { class: 'count' }),
      name: text('', { class: 'called' }),
      value: text('', { class: 'sum' }),
    };
    element.append(
      parts.title, svg('rect', { class: 'panel', ...shape }), svg('rect', { class: 'hatch', ...shape, fill: 'url(#hatch)' }),
      parts.track, parts.fill, parts.corner, parts.count, parts.name, parts.value,
    );
    return { element, parts, surface, w, h, says: { value: '', unit: '', share: null, count: 0 } };
  }

  /**
   * `values`: surface ID -> { value, unit, share, unknown, count, label }; `share`
   * is 0 to 1, or null for no bar, `count` how many of it need somebody.
   */
  setFields(values) {
    for (const [id, field] of this.fields) {
      const says = values.get(id);
      if (!says) continue;
      field.says = says;
      const { classList } = field.element;
      classList.toggle('unknown', says.unknown);
      classList.toggle('barless', says.share === null);
      classList.toggle('listed', says.count > 0);
      field.element.setAttribute('aria-label', says.label);
      // Also where a name had to be cut; only when it changed, or it would close.
      if (field.parts.title.textContent !== says.label) field.parts.title.textContent = says.label;
    }
    this.place();
  }

  fit(width) {
    if (!width) return;
    this.scale = Math.min(this.largest, width / this.width);
    this.place();
  }

  place() {
    const { scale } = this;
    const fields = [...this.fields.values()];
    const places = placesIn(fields.map(({ surface, w, h, says }) => ({ ...says, w, h, name: surface.name })), scale);
    const units = (pixels) => (pixels / scale).toFixed(2);
    fields.forEach(({ parts, says, w }, i) => {
      const { bar, corner, name, value } = places[i];
      const long = w * scale - 2 * bar.side;
      // As wide as it is high at the least: a little is not nothing.
      const full = says.share > 0 ? Math.max(bar.h, long * Math.min(1, says.share)) : 0;
      for (const [rect, width] of [[parts.track, long], [parts.fill, full]]) {
        const shape = { x: bar.side, y: bar.y, width, height: bar.h, rx: bar.h / 2 };
        for (const [key, pixels] of Object.entries(shape)) rect.setAttribute(key, units(pixels));
      }
      if (corner) {
        const side = corner.side / scale;
        const round = Math.min(this.radius + 2, side);
        parts.corner.setAttribute('d', `M${(w - side).toFixed(2)} 0H${w - round}A${round} ${round} 0 0 1 ${w} ${round}V${side.toFixed(2)}Z`);
        parts.count.textContent = says.count;
        parts.count.style.setProperty('font-size', `${units(corner.size)}px`);
        parts.count.setAttribute('x', (w - (corner.free + (FIGURE * String(says.count).length * corner.size) / 2) / scale).toFixed(2));
        parts.count.setAttribute('y', units(corner.free + ABOVE * corner.size));
      }
      this.say(parts.name, name, true);
      this.say(parts.value, value, false);
    });
  }

  /** Letters were counted so far. On the screen they are measured: the font is that of a theme. */
  say(element, { text: said, size, x, y, left, right }, shorten) {
    const { scale } = this;
    const put = (pixels) => element.style.setProperty('font-size', `${(pixels / scale).toFixed(2)}px`);
    if (element.textContent !== said) element.textContent = said;
    put(size);
    element.setAttribute('y', (y / scale).toFixed(2));
    const long = () => (element.getComputedTextLength?.() ?? 0) * scale;
    const room = right - left;
    if (shorten) {
      for (let keep = said.length - 2; keep > 0 && long() > room; keep--) element.textContent = `${said.slice(0, keep)}…`;
    } else if (long() > room) put((size * room) / long());
    element.setAttribute('x', (Math.min(x, right - long() / 2) / scale).toFixed(2));
  }

  lightUp(key) {
    const lit = this.cells.get(key)?.element;
    this.root.classList.toggle('spotting', Boolean(lit));
    for (const { element } of this.fields.values()) element.classList.toggle('spot', element === lit);
  }
}
