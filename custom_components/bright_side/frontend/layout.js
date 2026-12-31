// Where every panel goes: from azimuth, tilt and labels to a picture of the
// house from above (ADR-0011). Pure functions without a browser, so vitest
// can test them in Node.
//
// Two coordinate systems meet here. The *numbering* has row 1 at the eaves
// and column 1 on the left; it is what the owner counts and what the card
// configuration stores. The *picture* has x to the right and y down, in the
// units of the drawing.

const WIDE = { w: 42, h: 28 };
const UPRIGHT = { w: 32, h: 40 };
const GAP = 3;
const PAD = 5;
const HEADER = 17;
// About the width of a letter of the header; the drawing cannot be measured
// before it is on the screen.
const LETTER = 6.2;
const BAR = 8;
const SPACE = 4;
const FLAT_SPACE = 14;

/** A panel cell of the default format plus its gap: the unit of `move`. */
export const STEP = { x: WIDE.w + GAP, y: WIDE.h + GAP };

// Below this tilt a surface has no eaves to stand on, above the other one it
// is a wall. In between it is a roof.
const FLAT_BELOW = 12;
const WALL_FROM = 75;

export const NORTH = 0;
export const EAST = 1;
export const SOUTH = 2;
export const WEST = 3;

const size = (surface) => surface.panels.length || surface.peak_power / 400;

/** What each surface is: roof, wall, or a flat one next to the house. */
export function kindsOf(surfaces) {
  const kinds = surfaces.map((s) =>
    s.tilt >= WALL_FROM ? 'wall' : s.tilt < FLAT_BELOW ? 'flat' : 'roof',
  );
  // Without a pitched roof the flat one is the house, not something beside it.
  return kinds.includes('roof') ? kinds : kinds.map((k) => (k === 'flat' ? 'roof' : k));
}

/**
 * Degrees by which the house is turned so that its walls run straight.
 * The largest roof decides, or the largest wall when there is no roof.
 */
export function turnOf(surfaces) {
  const kinds = kindsOf(surfaces);
  const wanted = ['roof', 'wall'].find((k) => kinds.includes(k));
  const candidates = surfaces.filter((_, i) => kinds[i] === wanted);
  if (!candidates.length) return 0;
  const { azimuth } = candidates.reduce((a, b) => (size(b) > size(a) ? b : a));
  return azimuth - Math.round(azimuth / 90) * 90;
}

/** The side of the picture a direction points to. */
export function sideOf(azimuth, turn) {
  return ((Math.round((azimuth - turn) / 90) % 4) + 4) % 4;
}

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

/** The changes the owner made to a surface, by its name or its ID. */
export function changesOf(config, surface) {
  const all = config?.surfaces ?? {};
  return all[surface.name] ?? all[surface.id] ?? {};
}

export const obstaclesOf = (config, surface) =>
  (config?.obstacles ?? [])
    .map((o, index) => ({ ...o, index }))
    .filter((o) => o.surface === surface.name || o.surface === surface.id);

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
function blockOf(surface, kind, config, turn) {
  const changes = changesOf(config, surface);
  const side = kind === 'flat' ? SOUTH : sideOf(surface.azimuth, turn);
  const cell = changes.upright ? UPRIGHT : WIDE;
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

  const sideways = side === EAST || side === WEST;
  const across = sideways ? count.rows : count.columns;
  const down = sideways ? count.columns : count.rows;
  // Row 1 lies at the eaves, which point away from the ridge in the middle.
  const flipRows = (side === SOUTH || side === EAST) !== Boolean(changes.from_ridge);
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
  const w = Math.max(inner.w + 2 * PAD, surface.name.length * LETTER + 2 * PAD);
  const h = inner.h + HEADER + PAD;
  const origin = { x: (w - inner.w) / 2, y: HEADER };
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
  for (const side of [NORTH, SOUTH]) {
    for (const b of blocks.filter((k) => k.side === side)) {
      b.x = -b.w / 2;
      b.y = side === SOUTH ? edge[SOUTH] + SPACE : -edge[NORTH] - SPACE - b.h;
      edge[side] += SPACE + b.h;
    }
  }
}

function beside(blocks, edge) {
  for (const side of [EAST, WEST]) {
    for (const b of blocks.filter((k) => k.side === side)) {
      b.y = -b.h / 2;
      b.x = side === EAST ? edge[EAST] + SPACE : -edge[WEST] - SPACE - b.w;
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
 */
export function layoutOf(plant, config = {}) {
  const turn = turnOf(plant.surfaces);
  const kinds = kindsOf(plant.surfaces);
  const blocks = plant.surfaces.map((s, i) => blockOf(s, kinds[i], config, turn));
  const roofs = blocks.filter((b) => b.kind === 'roof');
  const walls = blocks.filter((b) => b.kind === 'wall');
  const flats = blocks.filter((b) => b.kind === 'flat');

  // How far the house reaches from its middle, per side.
  const edge = [0, 0, 0, 0];
  const upDown = roofs.filter(lies([NORTH, SOUTH]));
  around(upDown, edge);
  edge[EAST] = edge[WEST] = Math.max(0, ...upDown.map((b) => b.w / 2));
  // East and west roofs stand beside the others, in the middle of their height.
  const middle = (edge[SOUTH] - edge[NORTH]) / 2;
  const sideways = roofs.filter(lies([EAST, WEST]));
  beside(sideways, edge);
  for (const b of sideways) {
    b.y += middle;
    edge[NORTH] = Math.max(edge[NORTH], -b.y);
    edge[SOUTH] = Math.max(edge[SOUTH], b.y + b.h);
  }
  const wallsUpDown = walls.filter(lies([NORTH, SOUTH]));
  around(wallsUpDown, edge);
  // A balcony may be wider than the roof above it.
  for (const side of [EAST, WEST]) {
    edge[side] = Math.max(edge[side], ...wallsUpDown.map((b) => b.w / 2));
  }
  const wallsBeside = walls.filter(lies([EAST, WEST]));
  beside(wallsBeside, edge);
  for (const b of wallsBeside) b.y += (edge[SOUTH] - edge[NORTH]) / 2;

  let box = null;
  for (const b of [...roofs, ...walls]) box = include(box, b);

  const bars = [];
  if (config.facades !== false && plant.facades.length) {
    const house = box ?? { x: -60, y: -40, w: 120, h: 80 };
    const out = [0, 0, 0, 0];
    for (const facade of plant.facades) {
      const side = sideOf(facade.azimuth, turn);
      const off = SPACE + out[side]++ * (BAR + SPACE);
      const bar = { facade, side, x: house.x, y: house.y, w: house.w, h: house.h };
      if (side === NORTH) (bar.y -= off + BAR), (bar.h = BAR);
      if (side === SOUTH) (bar.y += house.h + off), (bar.h = BAR);
      if (side === WEST) (bar.x -= off + BAR), (bar.w = BAR);
      if (side === EAST) (bar.x += house.w + off), (bar.w = BAR);
      bars.push(bar);
    }
    box = house;
    for (const bar of bars) box = include(box, bar);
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
    b.y += b.move[1] * STEP.y;
    box = include(box, b);
  }
  return { turn, blocks, bars, box: box ?? { x: 0, y: 0, w: 100, h: 60 } };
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

/** Where on the edge of a box a direction leaves it, seen from its middle. */
export function onEdge(box, azimuth, turn, margin) {
  const a = ((azimuth - turn) * Math.PI) / 180;
  const dx = Math.sin(a);
  const dy = -Math.cos(a);
  const w = box.w / 2 + margin;
  const h = box.h / 2 + margin;
  const k = Math.min(w / Math.max(Math.abs(dx), 1e-9), h / Math.max(Math.abs(dy), 1e-9));
  return { x: box.x + box.w / 2 + dx * k, y: box.y + box.h / 2 + dy * k };
}
