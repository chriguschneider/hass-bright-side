// The house from above with one number per panel, drawn from the arrangement
// of the plant. It needs no card element: whoever shows it says what stands on
// every panel, and what a tap does.

import { layoutOf } from './layout.js';
import { html, Picture, PICTURE_STYLE } from './picture.js';

// Largest scale, as that of the house on the first tab.
const LARGEST = 1.8;
// The value of a panel: size in units, the pixels wanted and those it needs.
const VALUE = { size: 14, readable: 11, least: 9 };
// Widths of tabular figures and of what stands between them, in font sizes.
const widthOf = (text) => [...text].reduce((sum, c) => sum + (/\d/.test(c) ? 0.6 : 0.3), 0);

// A panel without a share has nothing to compare with: no bar, not an empty one.
const STYLE = `${PICTURE_STYLE}
  svg.house .cell.lone :is(.track, .fill) { display: none; }
  .house-scroll { overflow-x: auto; }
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
   * `share` is 0 to 1, or null where there is nothing to compare.
   */
  show({ plant, latitude, cells }) {
    const arrangement = plant.arrangement ?? {};
    const drawn = JSON.stringify([
      latitude, arrangement,
      plant.surfaces.map((s) => [s.id, s.name, s.azimuth, s.tilt, s.peak_power, s.panels.map((p) => p.label)]),
    ]);
    if (drawn !== this.drawn) this.draw(plant, arrangement, latitude, drawn);
    this.picture.setCells(cells);
    for (const [key, { element }] of this.picture.cells) element.classList.toggle('lone', (cells.get(key)?.share ?? null) === null);
    const longest = Math.max(1, ...[...cells.values()].map((c) => widthOf(c.text)));
    if (longest === this.longest) return;
    this.longest = longest;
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
    this.longest = 0;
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
    const widest = room / this.longest;
    const least = Math.min(LARGEST, VALUE.least / widest);
    const drawn = Math.max(width, Math.ceil(least * picture.width));
    picture.root.style.minWidth = drawn > width ? `${drawn}px` : '';
    picture.fit(drawn);
    const scale = Math.min(LARGEST, drawn / picture.width);
    const size = Math.min(Math.max(VALUE.size, VALUE.readable / scale), widest);
    picture.root.style.setProperty('--value-size', `${size.toFixed(1)}px`);
    picture.root.classList.remove('far');
  }
}
