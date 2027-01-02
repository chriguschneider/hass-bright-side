// Where every panel goes: from azimuth, tilt and labels to a picture of the
// house from above (ADR-0011). Pure functions without a browser, so vitest
// can test them in Node.
//
// Two coordinate systems meet here. The *numbering* has row 1 at the eaves
// and column 1 on the left; it is what the owner counts and what the card
// configuration stores. The *picture* has x to the right and y down, in the
// units of the drawing.

const WIDE = { w: 42, h: 34 };
const UPRIGHT = { w: 34, h: 44 };
const GAP = 3;
const PAD = 5;
// The line with the name of a surface, only in the editor.
const HEADER = 17;
// About the width of a letter of the header; the drawing cannot be measured
// before it is on the screen.
const LETTER = 6.2;
// On the page the names are larger, and a panel has its number above the value.
// Room is reserved for this many letters of a name at the most; when it is
// written, it is cut to the room its block really has.
const TITLE_LETTER = 8.2;
const TITLE_LETTERS = { least: 0, most: 22 };
const NUMBERED = { w: WIDE.w, h: 44 };
const BAR = 9;
// In the editor a bar holds the name of its facade, and a finger has to hit it.
const NAMED_BAR = 26;
const SPACE = 4;
const FLAT_SPACE = 18;

/** A panel cell of the default format plus its gap: the unit of `move`. */
export const STEP = { x: WIDE.w + GAP, y: WIDE.h + GAP };

// Below this tilt a surface has no eaves to stand on, above the other one it
// is a wall. In between it is a roof.
const FLAT_BELOW = 12;
const WALL_FROM = 75;

// The sides of the picture, clockwise.
export const TOP = 0;
export const RIGHT = 1;
export const BOTTOM = 2;
export const LEFT = 3;

// Up to this angle between the main roof and the equator the roof itself is
// the sunny side of the house, beyond it the side next to it is.
const SUNNY_WITHIN = 60;
// Between the tropics the sun passes on both sides of the house.
const TROPIC = 23.4;

const size = (surface) => surface.panels.length || surface.peak_power / 400;

/** What each surface is: roof, wall, or a flat one next to the house. */
export function kindsOf(surfaces) {
  const kinds = surfaces.map((s) =>
    s.tilt >= WALL_FROM ? 'wall' : s.tilt < FLAT_BELOW ? 'flat' : 'roof',
  );
  // Without a pitched roof the flat one is the house, not something beside it.
  return kinds.includes('roof') ? kinds : kinds.map((k) => (k === 'flat' ? 'roof' : k));
}

/** The angle between two directions, 0 to 180. */
const between = (a, b) => Math.abs(((((a - b) % 360) + 540) % 360) - 180);

/**
 * The direction that points down in the picture: the sunny side of the house.
 *
 * That is where the largest roof faces, or the largest wall when there is no
 * roof. When it does not face the equator (a roof to the east, a north roof in
 * Europe, a flat one laid out any way), it is the side of the same house that
 * does. The walls always run straight.
 */
export function sunnySide(surfaces, latitude) {
  const equator = latitude < 0 ? 0 : 180;
  const kinds = kindsOf(surfaces);
  const wanted = ['roof', 'wall'].find((k) => kinds.includes(k));
  const candidates = surfaces.filter((_, i) => kinds[i] === wanted);
  if (!candidates.length) return equator;
  const { azimuth } = candidates.reduce((a, b) => (size(b) > size(a) ? b : a));
  if (between(azimuth, equator) <= SUNNY_WITHIN) return azimuth;
  if (Math.abs(latitude) < TROPIC && between(azimuth, equator + 180) <= SUNNY_WITHIN) return azimuth;
  return [90, 180, 270].map((d) => azimuth + d).reduce((a, b) => (between(b, equator) < between(a, equator) ? b : a));
}

/** Degrees to take off a direction to get its angle in the picture, 0 is up. */
export const turnOf = (surfaces, latitude, rotate = 0) => sunnySide(surfaces, latitude) - 180 - rotate;

/** The side of the picture a direction points to. */
export function sideOf(azimuth, turn) {
  return ((Math.round((azimuth - turn) / 90) % 4) + 4) % 4;
}

/** The direction a side of the picture faces, in whole degrees from 0 to 359. */
export const azimuthOf = (side, turn) => ((Math.round(turn + side * 90) % 360) + 360) % 360;

const natural = new Intl.Collator('en', { numeric: true }).compare;

/** Row and column written in a label: "2.4", "Row 2 4", "B4". */
function pairOf(label) {
  const m = /(?:(?:^|[^A-Za-z])([A-Za-z])[\s.\-_]?|(\d+)[\s.\-_]+)(\d+)$/.exec(label);
  if (!m) return null;
  const row = m[1] ? m[1].toUpperCase().charCodeAt(0) - 64 : Number(m[2]);
  return [row, Number(m[3])];
}

const spread = (values) => Math.max(...values) - Math.min(...values) + 1;

/** Panels per row when nobody said: one row, or as even as eight allow. */
function evenColumns(count) {
  return count <= 6 ? count : Math.ceil(count / Math.ceil(count / 8));
}

/**
 * Place of every label in the numbering: Map label -> [row, column].
 *
 * Labels with a row and a column are believed as long as they name every
 * place once and leave no absurd holes (a serial number is not a place).
 * Everything else is counted through in its natural order.
 */
export function numbering(labels, columns) {
  const places = new Map();
  if (!labels.length) return places;
  const room = Math.max(6, 3 * labels.length);
  if (!columns) {
    const pairs = labels.map(pairOf);
    if (
      pairs.every(Boolean) &&
      // Everything in one long row says more about the wiring than the roof.
      (labels.length <= 8 || new Set(pairs.map((p) => p?.[0])).size > 1) &&
      new Set(pairs.map(String)).size === labels.length &&
      spread(pairs.map((p) => p[0])) <= room &&
      spread(pairs.map((p) => p[1])) <= room
    ) {
      labels.forEach((label, i) => places.set(label, pairs[i]));
      return places;
    }
  }
  const sorted = [...labels].sort(natural);
  const numbers = sorted.map((label) => (/^\d+$/.test(label) ? Number(label) : NaN));
  const counted =
    !numbers.some(Number.isNaN) &&
    new Set(numbers).size === labels.length &&
    spread(numbers) <= room;
  const at = counted ? numbers.map((n) => n - numbers[0]) : sorted.map((_, i) => i);
  const per = columns || evenColumns(at[at.length - 1] + 1);
  sorted.forEach((label, i) => {
    places.set(label, [Math.floor(at[i] / per) + 1, (at[i] % per) + 1]);
  });
  return places;
}

/** A label that fits its cell: of a serial number the end tells them apart. */
export function shortLabel(label, width) {
  const room = Math.floor(width / 6.6);
  return label.length > room ? `…${label.slice(1 - room)}` : label;
}

/** The changes the owner made to a surface, by its ID or its name. */
export function changesOf(config, surface) {
  const all = config?.surfaces ?? {};
  return all[surface.id] ?? all[surface.name] ?? {};
}

export const obstaclesOf = (config, surface) =>
  (config?.obstacles ?? [])
    .map((o, index) => ({ ...o, index }))
    .filter((o) => o.surface === surface.name || o.surface === surface.id);

/** Whether the owner took a facade out of the picture, by its name or its ID. */
export const isHidden = (config, facade) =>
  (config?.hidden_facades ?? []).some((key) => key === facade.name || key === facade.id);

/** Panels on their places, those the owner moved first. */
export function placesOf(surface, changes = {}) {
  const labels = surface.panels.map((p) => p.label);
  const places = numbering(labels, changes.columns);
  if (changes.column_first) {
    for (const [label, [row, column]] of places) places.set(label, [column, row]);
  }
  const moved = Object.entries(changes.panels ?? {}).filter(([l]) => places.has(l));
  const taken = new Set();
  const result = new Map();
  for (const [label, place] of moved) {
    if (taken.has(String(place))) continue;
    taken.add(String(place));
    result.set(label, [...place]);
  }
  // A panel added later may find its place occupied by one that was moved.
  let spare = 1;
  const top = Math.max(...[...places.values(), ...result.values()].map((p) => p[0]), 0);
  for (const [label, place] of places) {
    if (result.has(label)) continue;
    const free = taken.has(String(place)) ? [top + 1, spare++] : place;
    taken.add(String(free));
    result.set(label, free);
  }
  return result;
}

/** One surface as a block with its own origin. */
function blockOf(surface, kind, config, turn, names, numbered, letters) {
  const changes = changesOf(config, surface);
  const side = kind === 'flat' ? BOTTOM : sideOf(surface.azimuth, turn);
  const cell = changes.upright ? UPRIGHT : numbered ? NUMBERED : WIDE;
  const places = placesOf(surface, changes);
  const obstacles = obstaclesOf(config, surface);
  const single = !surface.panels.length;

  const rows = [...places.values()].map((p) => p[0]);
  const columns = [...places.values()].map((p) => p[1]);
  if (single) rows.push(1), columns.push(1, 3);
  for (const o of obstacles) {
    rows.push(Math.floor(o.row), Math.ceil(o.row + o.height) - 1);
    columns.push(Math.floor(o.column), Math.ceil(o.column + o.width) - 1);
  }
  const first = { row: Math.min(...rows), column: Math.min(...columns) };
  const count = { rows: spread(rows), columns: spread(columns) };

  const sideways = side === RIGHT || side === LEFT;
  const across = sideways ? count.rows : count.columns;
  const down = sideways ? count.columns : count.rows;
  // Row 1 lies at the eaves, which point away from the ridge in the middle.
  const flipRows = (side === BOTTOM || side === RIGHT) !== Boolean(changes.from_ridge);
  const flipColumns = Boolean(changes.mirror);

  /** Numbering -> cells of the picture; for a region of any size. */
  const toGrid = (row, column, height = 1, width = 1) => {
    let r = row - first.row;
    let c = column - first.column;
    if (flipRows) r = count.rows - r - height;
    if (flipColumns) c = count.columns - c - width;
    return sideways
      ? { x: r, y: c, w: height, h: width }
      : { x: c, y: r, w: width, h: height };
  };
  /** The way back, for a region of the same size. */
  const fromGrid = (x, y, height = 1, width = 1) => {
    let [r, c] = sideways ? [x, y] : [y, x];
    if (flipRows) r = count.rows - r - height;
    if (flipColumns) c = count.columns - c - width;
    return [r + first.row, c + first.column];
  };

  const pitch = { x: cell.w + GAP, y: cell.h + GAP };
  const inner = { w: across * pitch.x - GAP, h: down * pitch.y - GAP };
  const top = names || numbered ? HEADER : PAD;
  const named = numbered ? Math.min(Math.max(surface.name.length, letters.least), letters.most) * TITLE_LETTER
    : names ? surface.name.length * LETTER : 0;
  const w = Math.max(inner.w, named) + 2 * PAD;
  const h = inner.h + top + PAD;
  const origin = { x: (w - inner.w) / 2, y: top };
  const rect = (grid) => ({
    x: origin.x + grid.x * pitch.x,
    y: origin.y + grid.y * pitch.y,
    w: grid.w * pitch.x - GAP,
    h: grid.h * pitch.y - GAP,
  });

  return {
    surface,
    kind,
    side,
    // The ridge is opposite of the side the surface faces.
    ridge: (side + 2) % 4,
    count,
    first,
    pitch,
    origin,
    x: 0,
    y: 0,
    w,
    h,
    places,
    toGrid,
    fromGrid,
    rect,
    move: changes.move ?? [0, 0],
    cells: single
      ? [{ label: null, ...rect({ x: 0, y: 0, w: across, h: down }) }]
      : surface.panels.map((panel) => ({
          label: panel.label,
          ...rect(toGrid(...places.get(panel.label))),
        })),
    obstacles: obstacles.map((o) => ({
      index: o.index,
      type: o.type,
      ...rect(toGrid(o.row, o.column, o.height, o.width)),
    })),
  };
}

/** Grow a box so that it holds a rectangle. */
function include(box, r) {
  if (!box) return { x: r.x, y: r.y, w: r.w, h: r.h };
  const x = Math.min(box.x, r.x);
  const y = Math.min(box.y, r.y);
  return {
    x,
    y,
    w: Math.max(box.x + box.w, r.x + r.w) - x,
    h: Math.max(box.y + box.h, r.y + r.h) - y,
  };
}

/** Put blocks outside of what is there already, side by side with it. */
function around(blocks, edge) {
  for (const side of [TOP, BOTTOM]) {
    for (const b of blocks.filter((k) => k.side === side)) {
      b.x = -b.w / 2;
      b.y = side === BOTTOM ? edge[BOTTOM] + SPACE : -edge[TOP] - SPACE - b.h;
      edge[side] += SPACE + b.h;
    }
  }
}

function beside(blocks, edge) {
  for (const side of [RIGHT, LEFT]) {
    for (const b of blocks.filter((k) => k.side === side)) {
      b.y = -b.h / 2;
      b.x = side === RIGHT ? edge[RIGHT] + SPACE : -edge[LEFT] - SPACE - b.w;
      edge[side] += SPACE + b.w;
    }
  }
}

const lies = (sides) => (b) => sides.includes(b.side);

/**
 * The whole picture: blocks for the surfaces, bars for the facades.
 *
 * Roofs lie around the ridge, walls outside of them, flat surfaces to the
 * right of the house. What the owner moved keeps its distance from its
 * automatic place, so nothing else jumps when one surface is dragged.
 *
 * `house` is the box of roofs and walls: the sun is seen from its middle.
 *
 * The rest is for the editor. `names` leaves room for the names of surfaces
 * and facades, and keeps hidden facades in the picture, so that they can be
 * shown again. `spots` adds a place on every side of the house that has no
 * facade. `around` is the space left free around every surface.
 *
 * `numbered` is for the page: room for the name of every surface and for the
 * number above the value of every panel. `letters` is for how many letters of a
 * name there is room at the least and at the most.
 */
export function layoutOf(plant, config = {}, { latitude, names = false, numbered = false, spots: wanted = false, around: free = 0, letters = TITLE_LETTERS } = {}) {
  const turn = turnOf(plant.surfaces, latitude, config.rotate);
  const kinds = kindsOf(plant.surfaces);
  const blocks = plant.surfaces.map((s, i) => blockOf(s, kinds[i], config, turn, names, numbered, letters));
  const roofs = blocks.filter((b) => b.kind === 'roof');
  const walls = blocks.filter((b) => b.kind === 'wall');
  const flats = blocks.filter((b) => b.kind === 'flat');

  // How far the house reaches from its middle, per side.
  const edge = [0, 0, 0, 0];
  const upDown = roofs.filter(lies([TOP, BOTTOM]));
  around(upDown, edge);
  edge[RIGHT] = edge[LEFT] = Math.max(0, ...upDown.map((b) => b.w / 2));
  // East and west roofs stand beside the others, in the middle of their height.
  const middle = (edge[BOTTOM] - edge[TOP]) / 2;
  const sideways = roofs.filter(lies([RIGHT, LEFT]));
  beside(sideways, edge);
  for (const b of sideways) {
    b.y += middle;
    edge[TOP] = Math.max(edge[TOP], -b.y);
    edge[BOTTOM] = Math.max(edge[BOTTOM], b.y + b.h);
  }
  const wallsUpDown = walls.filter(lies([TOP, BOTTOM]));
  around(wallsUpDown, edge);
  // A balcony may be wider than the roof above it.
  for (const side of [RIGHT, LEFT]) {
    edge[side] = Math.max(edge[side], ...wallsUpDown.map((b) => b.w / 2));
  }
  const wallsBeside = walls.filter(lies([RIGHT, LEFT]));
  beside(wallsBeside, edge);
  for (const b of wallsBeside) b.y += (edge[BOTTOM] - edge[TOP]) / 2;

  let box = null;
  for (const b of [...roofs, ...walls]) box = include(box, b);

  const house = box ?? { x: -60, y: -40, w: 120, h: 80 };
  const bars = [];
  const spots = [];
  if (config.facades !== false) {
    const thick = names ? NAMED_BAR : BAR;
    const out = [0, 0, 0, 0];
    /** The next free strip on a side, from the house outwards. */
    const strip = (side) => {
      const off = SPACE + out[side]++ * (thick + SPACE);
      const bar = { side, x: house.x, y: house.y, w: house.w, h: house.h };
      if (side === TOP) (bar.y -= off + thick), (bar.h = thick);
      if (side === BOTTOM) (bar.y += house.h + off), (bar.h = thick);
      if (side === LEFT) (bar.x -= off + thick), (bar.w = thick);
      if (side === RIGHT) (bar.x += house.w + off), (bar.w = thick);
      return bar;
    };
    for (const facade of plant.facades) {
      const hidden = isHidden(config, facade);
      if (!hidden || names) bars.push({ facade, hidden, ...strip(sideOf(facade.azimuth, turn)) });
    }
    for (const side of wanted ? [TOP, RIGHT, BOTTOM, LEFT] : []) {
      if (!out[side]) spots.push({ azimuth: azimuthOf(side, turn), ...strip(side) });
    }
    for (const bar of [...bars, ...spots]) box = include(box ?? house, bar);
  }

  // Flat surfaces in a column to the right, in the middle of the height.
  const height = flats.reduce((sum, b) => sum + b.h + SPACE, -SPACE);
  let y = box ? box.y + box.h / 2 - height / 2 : 0;
  const x = box ? box.x + box.w + FLAT_SPACE : 0;
  for (const b of flats) {
    b.x = x;
    b.y = y;
    y += b.h + SPACE;
  }

  for (const b of blocks) {
    b.x += b.move[0] * STEP.x;
    // Moved by rows of panels, which are higher where they are numbered.
    b.y += b.move[1] * (numbered ? NUMBERED.h + GAP : STEP.y);
    box = include(box, { x: b.x - free, y: b.y - free, w: b.w + 2 * free, h: b.h + 2 * free });
  }
  return { turn, blocks, bars, spots, house, box: box ?? { x: 0, y: 0, w: 100, h: 60 } };
}

/** The largest empty rectangle of a surface, where an obstacle may stand. */
export function gapOf(block, width, height, grow) {
  const taken = new Set([...block.places.values()].map(String));
  const { first, count } = block;
  let best = null;
  for (let r = 0; r < count.rows; r++) {
    for (let c = 0; c < count.columns; c++) {
      let limit = count.columns - c;
      for (let h = 1; r + h <= count.rows && limit; h++) {
        let w = 0;
        while (w < limit && !taken.has(String([first.row + r + h - 1, first.column + c + w]))) w++;
        limit = w;
        if (w && (!best || w * h > best.width * best.height)) {
          best = { row: first.row + r, column: first.column + c, width: w, height: h };
        }
      }
    }
  }
  if (!best) return { row: first.row + count.rows, column: first.column, width, height };
  return grow ? best : { ...best, width: Math.min(width, best.width), height: Math.min(height, best.height) };
}
