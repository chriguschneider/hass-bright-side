// Everything about one panel in one box: how it is, what it delivered today,
// what shade takes from it over the year and where that shade stands. Under
// Shade it follows the panel that was chosen, under Yield the one that "Needs
// you" leads to.

import { energyUnit } from './format.js';
import { mark } from './icons.js';
import { button, keep, outcome, rows } from './page-parts.js';
import { dateIn } from './page-day.js';
import { dayRange } from './page-periods.js';
import { frameOf, hoursOfShade, lettersOf, mapOf, reachOf, summaryOf } from './page-sky.js';
import { html, quipped, svg } from './picture.js';
import { bestOf } from './values.js';

// A position of the sun in the drawing, and the space between two.
const CELL = 10;
const GAP = 1;
const SQUARE = CELL - GAP;

// Stripes over a position nobody has learned yet, in half of the square.
const STRIPES = [[0, 3, 3, 0], [0, 6, 6, 0], [0, 9, 9, 0], [3, 9, 9, 3], [6, 9, 9, 6]];
// Below this part of the sun known, the number of the year is a guess.
export const LEARNED_ENOUGH = 0.5;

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

/** What the integration says about one panel in `shading`, by its cell key. */
export const shadeOfPanel = (shading, cell) =>
  shading?.panels.find((p) => p.surface === cell.surface.id && p.panel === cell.label);

export const nameOf = (cell) => (cell.label ? `${cell.surface.name} ${cell.label}` : cell.surface.name);

/**
 * How a panel is: { kind, title, text, healthy }, `title` and `text` as a key
 * of the text module with its values; null when there is nothing to say.
 *
 * `look` is its entry under "Needs you", `hours` the spans of today in a known
 * shade, written out. `judged` says that the panels have been compared: without
 * that nobody may call one healthy, and one without neighbours is never judged.
 */
export function stateOf({ look, kwh, hours, judged, alone }) {
  if (look) {
    return look.kind === 'nothing'
      ? { kind: 'notice', title: ['nothingFor', { days: look.days }], text: ['nothingDo'] }
      : { kind: 'notice', title: ['weakForDays'], text: ['weakDo', { value: Math.round(look.loss * 100) }] };
  }
  if (kwh === null) return { kind: 'unknown', title: ['noData'] };
  const [first, second] = hours;
  if (first) {
    const values = { from: first[0], to: first[1], then: second?.[0], until: second?.[1] };
    const key = judged ? 'healthyShaded' : 'shaded';
    return { kind: judged ? 'ok' : 'unknown', title: [second ? `${key}Two` : key, values], healthy: judged };
  }
  if (judged) return { kind: 'ok', title: ['runsWell'], healthy: true };
  return alone ? null : { kind: 'unknown', title: ['noVerdictYet'], text: ['threeDays'] };
}

export class PanelBox {
  // What was said about a panel after it was corrected.
  notes = new Map();
  key = null;
  // The part of the sky all maps share, and what it was calculated from.
  places = null;

  /** `redraw` draws again what shows this box, after a correction. */
  constructor(page, redraw) {
    this.page = page;
    this.redraw = redraw;
    this.title = html('h2', { tabIndex: -1 });
    this.title.dataset.focus = 'panel-box';
    this.state = html('div');
    this.facts = html('div');
    this.map = html('div');
    this.actions = html('div');
    this.note = html('p', { className: 'answer', attributes: { role: 'status' } });
    this.root = html('section', { className: 'box panel-box', hidden: true },
      this.title, this.state, this.facts, this.map, this.actions, this.note);
  }

  /** Show the panel with this cell key, or none. */
  show(key) {
    const { insight } = this.page;
    const cell = insight.cells.find((c) => c.key === key);
    this.key = cell ? key : null;
    this.root.hidden = !cell;
    if (!cell) return;
    const name = nameOf(cell);
    if (this.title.textContent !== name) this.title.textContent = name;
    const learned = shadeOfPanel(insight.shading, cell);
    this.showState(cell, learned);
    this.showFacts(cell, learned);
    this.showMap(cell, learned);
    this.showActions(cell, learned);
    const note = this.notes.get(key);
    keep(this.note, [key, note ?? null], () => outcome(note));
  }

  showState(cell, learned) {
    const { page } = this;
    const { words, insight, hass } = page;
    let said = null;
    if (insight.settled) {
      const look = page.review?.looks.find((l) => l.cell.key === cell.key);
      const alone = cell.surface.panels.length < 2;
      said = stateOf({
        look, alone,
        kwh: insight.values.kwh.get(cell.key) ?? null,
        hours: this.hours(cell, learned, hass.config ?? {}),
        judged: !alone && Boolean(page.info?.needs && page.info.compared),
      });
    }
    // Only beside a healthy panel in a shade that is known today.
    const aside = said?.healthy && said.title[1]?.from && page.quips ? words('quipDark') : null;
    const text = ([key, values]) => words(key, key === 'weakDo' ? { value: page.number(values.value) } : values);
    keep(this.state, [said, aside], () => (said ? [html('div', { className: `status small-status ${said.kind}` }, mark(said.kind),
      html('div', {},
        quipped(html('strong', { textContent: text(said.title) }), aside),
        said.text ? html('small', { textContent: text(said.text) }) : null))] : []));
  }

  /** The spans of today in a known shade, as times of the clock. */
  hours(cell, learned, place) {
    const { insight, clock } = this.page;
    if (!learned || !insight.shading || !Number.isFinite(place.latitude) || !Number.isFinite(place.longitude)) return [];
    const day = dayRange(dateIn(Date.now(), place.time_zone), place.time_zone);
    return hoursOfShade(learned.blocked, cell.surface, insight.shading, place, day).map((span) => span.map((time) => clock(time)));
  }

  showFacts(cell, learned) {
    const { insight, words, number } = this.page;
    const { kwh } = insight.values;
    const { unit, digits, of } = energyUnit(kwh.values());
    const amount = (value) => (value === null ? '–' : `${number(of(value), digits)}\u00a0${unit}`);
    const pairs = [[words('today'), amount(kwh.get(cell.key) ?? null)]];
    if (cell.surface.panels.length > 1) {
      const best = bestOf(insight.cells, kwh).get(cell.surface.id);
      const some = insight.cells.some((c) => c.surface.id === cell.surface.id && (kwh.get(c.key) ?? null) !== null);
      pairs.push([words('rowBest'), some ? `${amount(best.value)} (${best.cell.label})` : '–']);
    }
    const year = learned?.year;
    if (year) {
      const value = words('percent', { value: number(Math.round(year.blocked * 100)) });
      pairs.push([words('rowYear'), year.learned < LEARNED_ENOUGH ? `${value}, ${words('notFully')}` : value]);
    }
    keep(this.facts, pairs, () => [rows(pairs)]);
  }

  /** The part of the sky all maps share: where the sun goes does not change. */
  sky() {
    const { insight, hass } = this.page;
    const { shading, cells } = insight;
    const latitude = hass.config?.latitude;
    if (!shading || !Number.isFinite(latitude)) return null;
    const surfaces = [...new Set(cells.map((c) => c.surface))];
    const places = JSON.stringify([latitude, surfaces.map((s) => [s.id, s.azimuth, s.tilt])]);
    if (this.places !== places) {
      this.places = places;
      this.reach = new Map(surfaces.map((s) => [s.id, reachOf(s, latitude, shading)]));
      this.frame = frameOf([...this.reach.values()], latitude, shading);
    }
    return { shading, reach: this.reach, frame: this.frame };
  }

  showMap(cell, learned) {
    const sky = this.sky();
    const blocked = learned?.blocked ?? {};
    keep(this.map, [cell.key, sky ? this.places : null, blocked], () => (sky ? this.drawMap(cell, blocked, sky) : []));
  }

  drawMap(cell, blocked, { shading, reach: reaches, frame }) {
    const { words, number } = this.page;
    const reach = reaches.get(cell.surface.id);
    const { columns, rows: lines, first, around } = frame;
    const { known, of, strongest } = summaryOf(blocked, reach, shading);
    const width = columns * CELL;
    const height = lines * CELL;
    const picture = svg('svg', { class: 'sky', viewBox: `0 0 ${width} ${height + 14}`, 'aria-hidden': 'true' },
      svg('path', { class: 'ground', d: `M0 ${height + 0.5}H${width}` }),
      ...mapOf(blocked, reach, frame).flatMap(({ column, row, blocked: share }) =>
        place(share, column * CELL + GAP / 2, (lines - 1 - row) * CELL + GAP / 2)));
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
    const entry = (name, share) => html('span', {}, svg('svg', { viewBox: `0 0 ${SQUARE} ${SQUARE}`, 'aria-hidden': 'true' }, ...place(share, 0, 0)), words(name));
    return [
      html('h3', { textContent: words('shadeFrom') }),
      picture,
      html('div', { className: 'keys' }, entry('keyUnknown', null), entry('keyFree', 0), entry('keySome', 0.25), entry('keyMost', 0.9)),
      ...said.map((textContent) => html('p', { textContent })),
      html('p', { className: 'muted small', textContent: words('shadeText') }),
    ];
  }

  showActions(cell, learned) {
    const { words, admin, card } = this.page;
    const name = nameOf(cell);
    const known = Object.keys(learned?.blocked ?? {}).length > 0;
    const mayAccept = card.mayAccept(cell);
    const forget = admin && known;
    keep(this.actions, [cell.key, mayAccept, forget], () => (mayAccept || forget ? [html('div', { className: 'buttons' },
      mayAccept ? button({
        text: words('accept'), label: words('acceptOf', { panel: name }), focus: `accept ${cell.key}`, sure: card.question('accept', name),
        run: () => this.correct(cell, 'accept'),
      }) : null,
      forget ? button({
        text: words('forget'), label: words('forgetOf', { panel: name }), focus: `forget ${cell.key}`, sure: card.question('forget', name),
        run: () => this.correct(cell, 'forget'),
      }) : null)] : []));
  }

  async correct(cell, action) {
    this.notes.set(cell.key, await this.page.card.correct(cell, action));
    this.redraw();
    // A button that is gone takes the focus with it.
    if (this.key === cell.key && !this.root.getRootNode?.().activeElement) this.title.focus({ preventScroll: true });
  }
}
