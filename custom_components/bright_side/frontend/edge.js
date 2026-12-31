// The edge of the tile as a dial: the sun stands where a ray from the middle
// of the house towards it leaves the tile (ADR-0011). Pure, in pixels of the
// tile, with angles in degrees clockwise from the top.

const RAD = Math.PI / 180;
// Clearances in pixels: of a time to the other writing, and to the line.
const AIR = 3;
const LINE_AIR = 9;
// The line stays round in the corners of a tile that is not.
const SOFTEST = 10;
// How far from its end of the line a time may move, in degrees.
const REACH = 70;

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
    const parts = Math.max(1, Math.ceil(Math.abs(turn) / 1.5));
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

const hits = (a, b, air) =>
  Math.abs(a.x - b.x) < (a.w + b.w) / 2 + air && Math.abs(a.y - b.y) < (a.h + b.h) / 2 + air;

/**
 * Where the time of sunrise or sunset is written: beyond the end of the line,
 * as its continuation, or beside its end when there is no room. Null when
 * there is none at all.
 *
 * `away` is the direction that leads away from the line, 1 or -1; `taken` are
 * boxes with their middle in `x`, `y`.
 */
export function timePlace(frame, { inset, inner, angle, away, w, h, taken, track }) {
  const { w: W, h: H, radius } = frame;
  const inside = (box) =>
    [-1, 1].every((i) => [-1, 1].every((j) =>
      outside(box.x + (i * w) / 2 - W / 2, box.y + (j * h) / 2 - H / 2, W / 2, H / 2, radius) < -1));
  const free = (box) => inside(box) && !taken.some((t) => hits(box, t, AIR));
  const clear = (box) => !track.some((p) => hits(box, { ...p, w: 0, h: 0 }, LINE_AIR));
  const spot = (turn, depth) => {
    const p = edgePoint(frame, inset, angle + turn);
    const sides = [p.x, W - p.x, p.y, H - p.y];
    const side = sides.indexOf(Math.min(...sides));
    if (side > 1) return { x: p.x, y: side === 2 ? depth : H - depth, w, h, flat: true };
    const x = Math.max(inset, w / 2 + 4);
    return { x: side ? W - x : x, y: p.y, w, h, flat: false };
  };
  for (let d = 0; d <= REACH; d++) {
    const box = spot(away * d, inset);
    if (free(box) && clear(box)) return box;
  }
  for (let d = 0; d <= REACH; d++) {
    const box = spot(-away * d, inner);
    if (box.flat && free(box)) return box;
  }
  return null;
}
