// A view of Solar: what was learned about the shade of every panel.

import { button, empty, keep, outcome } from './page-parts.js';
import { frameOf, lettersOf, mapOf, reachOf, summaryOf } from './page-sky.js';
import { cellKey, html, quip, svg } from './picture.js';

// A position of the sun in the drawing, and the space between two.
const CELL = 10;
const GAP = 1;
const SQUARE = CELL - GAP;

// Stripes over a position nobody has learned yet, in half of the square.
const STRIPES = [[0, 3, 3, 0], [0, 6, 6, 0], [0, 9, 9, 0], [3, 9, 9, 3], [6, 9, 9, 6]];

/** One position: stripes, an empty field, or a square as large as the shade. */
function place(blocked, x, y) {
  if (blocked === null) {
    return [svg('path', { class: 'nobody', d: STRIPES.map(([a, b, c, d]) => `M${x + a} ${y + b}L${x + c} ${y + d}`).join('') })];
  }
  const field = svg('rect', { class: 'free', x, y, width: SQUARE, height: SQUARE, rx: 1.5 });
  if (blocked < 0.1) return [field];
  const side = SQUARE * Math.sqrt(blocked);
  return [field, svg('rect', { class: 'shade', x: x + (SQUARE - side) / 2, y: y + (SQUARE - side) / 2, width: side, height: side, rx: 1 })];
}

export class ShadeTab {
  // What was said about a panel after it was corrected.
  notes = new Map();

  constructor(page) {
    this.page = page;
    const { words } = page;
    const key = (name, blocked) => html('span', {}, svg('svg', { viewBox: `0 0 ${SQUARE} ${SQUARE}`, 'aria-hidden': 'true' }, ...place(blocked, 0, 0)), words(name));
    this.aside = quip('');
    this.empty = empty(words('shadeEmpty'), page.go(page.address('solar'), words('showPanels'), 'panels', 'button main'), this.aside);
    this.about = html('section', { className: 'box' },
      html('p', { textContent: words('shadeText') }),
      html('div', { className: 'keys' }, key('keyUnknown', null), key('keyFree', 0), key('keySome', 0.25), key('keyMost', 0.9)));
    this.maps = html('div', { className: 'maps' });
    this.root = html('div', { className: 'stack' }, this.empty, this.about, this.maps);
  }

  update() {
    const { insight, words, admin, hass } = this.page;
    const { shading, cells } = insight;
    const latitude = hass.config?.latitude;
    // Many maps of which none shows anything would say less than one sentence.
    const learned = Boolean(shading?.panels.some((p) => Object.keys(p.blocked).length));
    this.empty.hidden = learned;
    // Only once it is read: what is missing is not the same as nothing learned.
    this.aside.textContent = this.page.quips && shading && !learned ? words('quipShade') : '';
    this.about.hidden = this.maps.hidden = !learned && !this.notes.size;
    if (!shading || !Number.isFinite(latitude)) return void keep(this.maps, null, () => []);
    const blocked = new Map(shading.panels.map((p) => [cellKey(p.surface, p.panel), p.blocked]));
    // Where the sun goes does not change; it takes a few milliseconds.
    const surfaces = [...new Set(cells.map((c) => c.surface))];
    const places = JSON.stringify([latitude, surfaces.map((s) => [s.id, s.azimuth, s.tilt])]);
    if (this.places !== places) {
      this.places = places;
      this.reach = new Map(surfaces.map((s) => [s.id, reachOf(s, latitude, shading)]));
      this.frame = frameOf([...this.reach.values()], latitude, shading);
    }
    const shown = cells.map((c) => [c.key, blocked.get(c.key) ?? {}, this.notes.get(c.key) ?? null, this.page.card.mayAccept(c)]);
    keep(this.maps, [shown, admin, places], () => cells.map((cell, i) => this.map(cell, ...shown[i].slice(1))));
  }

  map(cell, blocked, note, mayAccept) {
    const { words, admin, number } = this.page;
    const { shading } = this.page.insight;
    const reach = this.reach.get(cell.surface.id);
    const { columns, rows, first, around } = this.frame;
    const { known, of, strongest } = summaryOf(blocked, reach, shading);
    const name = cell.label ? `${cell.surface.name} ${cell.label}` : cell.surface.name;
    const width = columns * CELL;
    const height = rows * CELL;
    const picture = svg('svg', { class: 'sky', viewBox: `0 0 ${width} ${height + 14}`, 'aria-hidden': 'true' },
      svg('path', { class: 'ground', d: `M0 ${height + 0.5}H${width}` }),
      ...mapOf(blocked, reach, this.frame).flatMap(({ column, row, blocked: share }) =>
        place(share, column * CELL + GAP / 2, (rows - 1 - row) * CELL + GAP / 2)));
    for (let azimuth = 0; azimuth < 360; azimuth += 45) {
      const x = (((azimuth / shading.azimuth - first + around) % around)) * CELL;
      if (x < 6 || x > width - 6) continue;
      const letter = svg('text', { x, y: height + 11 });
      letter.textContent = lettersOf(azimuth).map((w) => words(w)).join('');
      picture.append(letter);
    }
    const said = !known ? [words('nothingLearned')] : [
      words('learnedOf', { known: number(known), of: number(of) }),
      strongest ? words('strongest', {
        value: number(strongest.blocked * 100), low: number(strongest.low), high: number(strongest.high),
        where: lettersOf(strongest.azimuth).map((w) => words(w)).join(''),
      }) : words('noShade'),
    ];
    return html('section', { className: 'box' },
      html('h2', { textContent: name }),
      picture,
      ...said.map((textContent) => html('p', { textContent })),
      mayAccept || (admin && known) ? html('div', { className: 'buttons' },
        mayAccept ? button({
          text: words('accept'), label: words('acceptOf', { panel: name }), focus: `accept ${cell.key}`, sure: this.page.card.question('accept', name),
          run: () => this.correct(cell, 'accept'),
        }) : null,
        admin && known ? button({
          text: words('forget'), label: words('forgetOf', { panel: name }), focus: `forget ${cell.key}`, sure: this.page.card.question('forget', name),
          run: () => this.correct(cell, 'forget'),
        }) : null) : null,
      note ? html('p', { className: 'answer', attributes: { role: 'status' } }, ...outcome(note)) : null);
  }

  async correct(cell, action) {
    this.notes.set(cell.key, await this.page.card.correct(cell, action));
    this.update();
  }
}
