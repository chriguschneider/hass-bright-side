// The house from above with one number per panel, drawn from the arrangement
// of the plant. It needs no card element: whoever shows it says what stands on
// every panel, and what a tap does.

import { layoutOf } from './layout.js';
import { html, Picture, PICTURE_STYLE } from './picture.js';

// Largest scale, as that of the house on the first tab.
const LARGEST = 1.8;
// The value of a panel: size in units, the largest that suits its height, the
// pixels wanted and those it needs.
const VALUE = { size: 14, most: 20, readable: 11, least: 9 };
// The number above it: its size in units at the most, and in pixels at the
// least, as on every picture.
const NUMBER = { size: 13, smallest: 6 };
// A line of text reaches this far above and below its baseline, in font sizes.
const ABOVE = 0.8;
const BELOW = 0.2;
// In units: what a number keeps free at the top of its panel. In a marked panel
// it also keeps clear of the corner: how far it may reach to the right of the
// middle, and to the left.
const TOP_FREE = 2;
const BEFORE_MARK = 9;
const TO_EDGE = 19;
// Widths of tabular figures and of what stands between them, in font sizes.
const widthOf = (text) => [...text].reduce((sum, c) => sum + (/[.,: ]/.test(c) ? 0.3 : 0.6), 0);

// A panel without a share has nothing to compare with: no bar, not an empty one.
const STYLE = `${PICTURE_STYLE}
  svg.house .cell.lone :is(.track, .fill) { display: none; }
  .house-scroll { overflow-x: auto; }
  svg.house .cell.tinted .panel { fill: color-mix(in srgb, #0d2233 var(--tint), var(--bs-panel)); }
  svg.house .cell.pale .value { opacity: 0.6; }
  svg.house .cell[aria-pressed='true'] .panel { stroke: var(--primary-text-color); stroke-width: 3; }
`;

export class House {
  picture = null;
  // What the picture was drawn from, to draw it again only when that changes.
  drawn = '';
  // Of the values written last, the widest in font sizes.
  longest = 1;

  /** `tap(key, element)` opens what there is about a panel. */
  constructor(words, tap) {
    this.words = words;
    this.tap = tap;
    this.place = html('div', { className: 'house-scroll' });
    this.root = html('div', {}, html('style', { textContent: STYLE }), this.place);
    this.size = globalThis.ResizeObserver ? new ResizeObserver(() => this.fit()) : null;
  }

  /**
   * `cells`: cell key -> { text, share, state: 'weak' or 'unknown', label };
   * `share` is 0 to 1, or null where there is nothing to compare. A cell may
   * also be `pale` (its value is not sure), have a `tint` from 0 to 1 that
   * darkens its panel, and be `pressed`: then panels are chosen, not opened.
   */
  show({ plant, latitude, cells }) {
    const arrangement = plant.arrangement ?? {};
    const drawn = JSON.stringify([
      latitude, arrangement,
      plant.surfaces.map((s) => [s.id, s.name, s.azimuth, s.tilt, s.peak_power, s.panels.map((p) => p.label)]),
    ]);
    if (drawn !== this.drawn) this.draw(plant, arrangement, latitude, drawn);
    this.picture.setCells(cells);
    for (const [key, { element }] of this.picture.cells) {
      const { share = null, pale, tint, pressed } = cells.get(key) ?? {};
      element.classList.toggle('lone', share === null);
      element.classList.toggle('pale', Boolean(pale));
      element.classList.toggle('tinted', tint > 0);
      element.style.setProperty('--tint', `${Math.round((tint ?? 0) * 100)}%`);
      if (pressed === undefined) continue;
      element.setAttribute('aria-pressed', String(pressed));
      element.removeAttribute?.('aria-haspopup');
    }
    this.longest = Math.max(1, ...[...cells.values()].map((c) => widthOf(c.text)));
    // Also when only a corner came or went: a number has to keep clear of it.
    this.fit();
  }

  draw(plant, arrangement, latitude, drawn) {
    this.drawn = drawn;
    const focused = this.root.getRootNode?.().activeElement?.dataset?.cell;
    // Facades have no energy of their own, so there is no bar to tap.
    const layout = layoutOf(plant, { ...arrangement, facades: false }, { latitude, numbered: true });
    const picture = new Picture(layout, this.words, { ids: true, largest: LARGEST });
    const open = (event) => {
      const target = event.target.closest?.('[data-cell]');
      if (!target) return false;
      this.tap(target.dataset.cell, target);
      return true;
    };
    picture.root.addEventListener('click', open);
    picture.root.addEventListener('keydown', (event) => {
      if ((event.key === 'Enter' || event.key === ' ') && open(event)) event.preventDefault();
    });
    this.picture = picture;
    this.place.replaceChildren(picture.root);
    this.size?.disconnect();
    this.size?.observe(this.place);
    // Somebody may stand on a panel while the house is drawn anew.
    picture.cells.get(focused)?.element.focus();
  }

  /**
   * The values stay readable. The number of a panel gives way first (as on
   * every picture); when a value would still be too small, the house is drawn
   * wider than there is room for and can be moved sideways.
   */
  fit() {
    const { picture } = this;
    const width = this.place.clientWidth;
    if (!picture || !width) return;
    // A panel is as wide as its bar and 10 units; 3 of them stay free.
    const room = Math.min(...[...picture.cells.values()].map((c) => c.room)) + 7;
    const widest = Math.min(VALUE.most, room / this.longest);
    const least = Math.min(LARGEST, VALUE.least / widest);
    const drawn = Math.max(width, Math.ceil(least * picture.width));
    picture.root.style.minWidth = drawn > width ? `${drawn}px` : '';
    picture.fit(drawn);
    const scale = Math.min(LARGEST, drawn / picture.width);
    const size = Math.min(Math.max(VALUE.size, VALUE.readable / scale), widest);
    picture.root.style.setProperty('--value-size', `${size.toFixed(1)}px`);
    picture.root.classList.remove('far');
    this.placeNumbers(scale, Number(size.toFixed(1)));
  }

  /**
   * The number of a panel gives way to its value: it stands above it without
   * touching, smaller where the panel is not high enough for both, and not at
   * all when it would be too small to read. Its name stays in the label.
   */
  placeNumbers(scale, value) {
    const { picture } = this;
    const cells = [...picture.cells.values()].map((cell) => ({
      ...cell, number: [...cell.element.children].find((child) => child.getAttribute('class') === 'id'),
    })).filter((cell) => cell.number);
    if (!cells.length) return;
    // A pixel between them at the least.
    const gap = Math.max(1.5, 1 / scale);
    // From the baseline of the value up to the top of the panel: 33 units.
    const size = Math.floor(10 * Math.max(0, Math.min(NUMBER.size, Math.max(10.5, 9 / scale), 33 - ABOVE * value - gap - TOP_FREE))) / 10;
    picture.root.style.setProperty('--id-size', `${size}px`);
    picture.root.classList.toggle('unnumbered', size * scale < NUMBER.smallest);
    for (const { element, number, value: written } of cells) {
      // A number beside a corner moves over, and gets smaller only when that is not enough.
      const marked = element.classList.contains('weak') || element.classList.contains('known');
      const em = widthOf(number.textContent);
      const own = marked ? Math.min(size, Math.floor((10 * (BEFORE_MARK + TO_EDGE)) / em) / 10) : size;
      const over = marked ? Math.max(0, (own * em) / 2 - BEFORE_MARK) : 0;
      number.setAttribute('x', Number(written.getAttribute('x')) - Math.ceil(10 * over) / 10);
      number.style.setProperty('--id-size', `${own}px`);
      number.setAttribute('display', own * scale < NUMBER.smallest ? 'none' : 'inline');
      const above = Number(written.getAttribute('y')) - ABOVE * value - gap - BELOW * size;
      number.setAttribute('y', Math.floor(10 * above) / 10);
    }
  }
}
