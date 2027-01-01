// The edge of the tile as a dial: the sun stands where a ray from the middle
// of the house towards it leaves the tile (ADR-0011). Pure, in pixels of the
// tile, with angles in degrees clockwise from the top.

const RAD = Math.PI / 180;
// Clearances in pixels: between two pieces of writing, and of a time to the
// end of the line it stands behind.
const AIR = 3;
const GAP = 7;
// The line stays round in the corners of a tile that is not.
const SOFTEST = 10;

/** The shorter way from one angle to another, -180 to 180. */
export const turnBetween = (from, to) => ((((to - from) % 360) + 540) % 360) - 180;

/** Distance to a rounded rectangle around the origin, negative inside. */
function outside(x, y, a, b, r) {
  const dx = Math.abs(x) - a + r;
  const dy = Math.abs(y) - b + r;
  return Math.hypot(Math.max(dx, 0), Math.max(dy, 0)) + Math.min(Math.max(dx, dy), 0) - r;
}

/**
 * Where the direction `angle` meets the edge.
 *
 * `frame`: width `w`, height `h` and corner `radius` of the tile, and the
 * middle of the house `cx`, `cy`. `inset` is the distance to the edge.
 */
export function edgePoint({ w, h, radius, cx, cy }, inset, angle) {
  const [a, b] = [w / 2 - inset, h / 2 - inset];
  const r = Math.min(Math.max(SOFTEST, radius - inset), a, b);
  const dx = Math.sin(angle * RAD);
  const dy = -Math.cos(angle * RAD);
  let low = 0;
  let high = w + h;
  for (let n = 0; n < 24; n++) {
    const k = (low + high) / 2;
    if (outside(cx + dx * k - w / 2, cy + dy * k - h / 2, a, b, r) < 0) low = k;
    else high = k;
  }
  return { x: cx + dx * low, y: cy + dy * low };
}

/** The way of the sun, `path` of { time, angle }, as points on the edge. */
export function trackOf(frame, inset, path) {
  const points = [];
  path.forEach(({ time, angle }, i) => {
    const before = path[i - 1];
    if (!before) return void points.push({ time, ...edgePoint(frame, inset, angle) });
    // Near the zenith the sun changes its direction within minutes; straight
    // lines between the steps would cut the corners of the tile.
    const turn = turnBetween(before.angle, angle);
    const parts = Math.max(1, Math.ceil(Math.abs(turn) / 0.75));
    for (let k = 1; k <= parts; k++) {
      points.push({
        time: before.time + ((time - before.time) * k) / parts,
        ...edgePoint(frame, inset, before.angle + (turn * k) / parts),
      });
    }
  });
  return points;
}

/** The point of a track at a time. */
export function pointAt(track, time) {
  const i = track.findIndex((p) => p.time >= time);
  if (i < 0) return track.at(-1);
  if (i === 0) return track[0];
  const [a, b] = [track[i - 1], track[i]];
  const share = (time - a.time) / (b.time - a.time || 1);
  return { time, x: a.x + (b.x - a.x) * share, y: a.y + (b.y - a.y) * share };
}

/** The time of the track next to a pointer; of two equal ones the nearer. */
export function timeNear(track, { x, y }, current) {
  let best = null;
  for (const p of track) {
    // An hour counts as much as a pixel: enough to stay on the right branch
    // where the sun turns back, too little to notice anywhere else.
    const cost = Math.hypot(p.x - x, p.y - y) + Math.abs(p.time - current) / 3_600_000;
    if (!best || cost < best.cost) best = { cost, time: p.time };
  }
  return best?.time ?? null;
}

/** The middle line of a piece of writing along the edge, as little boxes. */
export const boxesOf = (run, h) => run.map(({ x, y }) => ({ x, y, w: h, h }));

/** Whether two boxes, given by their middle, come closer than `air`. */
export const hits = (a, b, air = AIR) =>
  Math.abs(a.x - b.x) < (a.w + b.w) / 2 + air && Math.abs(a.y - b.y) < (a.h + b.h) / 2 + air;

/**
 * Where the line of the day begins and ends: { sense, rise, set, free }.
 *
 * `sense` is the direction of the sun around the house, 1 clockwise; `rise`
 * and `set` are angles. Between the tropics the sun may turn back on its way:
 * then they are the outermost ones. `free` is what is left of the circle.
 */
export function endsOf(angles) {
  let sum = 0;
  const sums = angles.map((angle, i) => (sum += i ? turnBetween(angles[i - 1], angle) : 0));
  const sense = Math.sign(sum) || 1;
  const [low, high] = [Math.min(...sums), Math.max(...sums)];
  const [first, last] = sense > 0 ? [low, high] : [high, low];
  return { sense, rise: angles[0] + first, set: angles[0] + last, free: 360 - (high - low) };
}

/** Points every pixel along the edge, from an angle on, over `turn` degrees. */
function walk(frame, inset, angle, turn) {
  const points = [];
  const steps = Math.ceil(Math.abs(turn) * 2);
  let before = edgePoint(frame, inset, angle);
  let way = 0;
  for (let i = 1; i <= steps; i++) {
    const p = edgePoint(frame, inset, angle + (turn * i) / steps);
    const far = Math.hypot(p.x - before.x, p.y - before.y);
    for (; points.length <= way + far; ) {
      const share = far ? (points.length - way) / far : 0;
      points.push({ x: before.x + (p.x - before.x) * share, y: before.y + (p.y - before.y) * share });
    }
    way += far;
    before = p;
  }
  return points;
}

/** Whether a run stays on one side of the tile, not bent around a corner. */
const isStraight = (run) => ['x', 'y'].some((axis) => run.every((p) => Math.abs(p[axis] - run[0][axis]) <= 0.5));

/** Turn a run so that writing along it is not upside down. */
function readable(run, clockwise) {
  if (!run.length) return run;
  const way = clockwise ? run : [...run].reverse();
  const [a, b] = [way[0], way.at(-1)];
  return b.x < a.x && Math.abs(b.x - a.x) > Math.abs(b.y - a.y) ? [...way].reverse() : way;
}

/**
 * The runs on which sunrise and sunset are written: in line with the line of
 * the day, after its ends and on a straight piece of the edge. Where the ends
 * leave no room for both (a night of a few hours) they stand beside the line,
 * on its inner side.
 *
 * `widths` are the lengths of the two texts, `inner` the inset beside the
 * line, `sun` the ring or the moon as a box: a text makes way for it, except
 * beside the line when there is no other room.
 */
export function endRuns(frame, { inset, inner, ends, widths, sun }) {
  const { sense, rise, set, free } = ends;
  const place = (points, width, room, ring = sun) => {
    for (let skip = GAP; skip + width <= Math.min(room, points.length - 1); skip++) {
      const run = points.slice(skip, skip + width + 1);
      if (isStraight(run) && (!ring || !boxesOf(run, 9).some((b) => hits(b, ring, 1)))) return run;
    }
    return null;
  };
  const outside = free > 0 ? walk(frame, inset, rise, -sense * free) : [];
  const [first, second] = widths;
  let runs = [
    place(outside, first, outside.length - second - 2 * GAP),
    place([...outside].reverse(), second, outside.length - first - 2 * GAP),
  ];
  if (!runs[0] || !runs[1] || (runs[0].some((a) => runs[1].some((b) => Math.hypot(a.x - b.x, a.y - b.y) < 9)))) {
    const back = 360 - free;
    // Rather under the sun than missing; nothing on a tile without room.
    const beside = (points, width) => place(points, width, Infinity) ?? place(points, width, Infinity, null) ?? [];
    runs = [
      beside(walk(frame, inner, rise, sense * Math.min(back, 170)), first),
      beside(walk(frame, inner, set, -sense * Math.min(back, 170)), second),
    ];
    return [readable(runs[0], sense > 0), readable(runs[1], sense < 0)];
  }
  return [readable(runs[0], sense < 0), readable(runs[1], sense > 0)];
}

/** The direction from the edge into the tile, at a point of the line. */
function inward({ w, h, radius }, inset, { x, y }) {
  const [a, b] = [w / 2 - inset, h / 2 - inset];
  const r = Math.min(Math.max(SOFTEST, radius - inset), a, b);
  const at = (dx, dy) => outside(x + dx - w / 2, y + dy - h / 2, a, b, r);
  const [nx, ny] = [at(-1, 0) - at(1, 0), at(0, -1) - at(0, 1)];
  const length = Math.hypot(nx, ny) || 1;
  return { x: nx / length, y: ny / length };
}

/**
 * Where the time of the sun is written: { x, y, w, h, turn }, the box around
 * its middle and the rotation of the text.
 *
 * Right beside the ring on its inner side, level where there is room. Beside
 * a panel or a facade it follows the edge, where there always is.
 */
export function besideSun(frame, { inset, spot, ring, w, h, blocks }) {
  const n = inward(frame, inset, spot);
  const turned = spot.x > frame.w / 2 ? 90 : -90;
  const inside = (value, size, whole) => Math.min(whole - size / 2 - 5, Math.max(size / 2 + 5, value));
  const box = (level, slide) => {
    const [bw, bh] = level ? [w, h] : [h, w];
    const far = ring + 2 + (Math.abs(n.x) * bw + Math.abs(n.y) * bh) / 2;
    return {
      x: inside(spot.x + n.x * far - n.y * slide, bw, frame.w),
      y: inside(spot.y + n.y * far + n.x * slide, bh, frame.h),
      w: bw, h: bh, turn: level ? 0 : turned,
    };
  };
  const [a, c] = [frame.w / 2 - inset - 3, frame.h / 2 - inset - 3];
  const round = Math.min(Math.max(SOFTEST, frame.radius - inset - 3), a, c);
  // Its corners stay inside of the line, also where that goes round a corner.
  const within = (b) => [-1, 1].every((i) => [-1, 1].every((j) =>
    outside(b.x + (i * b.w) / 2 - frame.w / 2, b.y + (j * b.h) / 2 - frame.h / 2, a, c, round) <= 0));
  const free = (b) =>
    within(b) && !blocks.some((other) => hits(b, other, 1)) &&
    Math.hypot(Math.max(0, Math.abs(b.x - spot.x) - b.w / 2), Math.max(0, Math.abs(b.y - spot.y) - b.h / 2)) > ring;
  const slides = (from, to) => [...Array(to - from + 1).keys()].flatMap((k) => [k + from, -k - from]);
  for (const [level, from, to] of [[true, 0, 12], [false, 0, 40], [true, 13, 60], [false, 41, 60]]) {
    for (const slide of slides(from, to)) {
      const b = box(level, slide);
      if (free(b)) return b;
    }
  }
  return box(false, 0);
}
