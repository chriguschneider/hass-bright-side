// The edge of the tile: where the sun stands, and what is written beside it.
import { describe, expect, it } from 'vitest';
import { sunDay } from '../custom_components/bright_side/frontend/day.js';
import {
  besideSun, boxesOf, edgePoint, endRuns, endsOf, hits, pointAt, timeNear, trackOf, turnBetween,
} from '../custom_components/bright_side/frontend/edge.js';

const HOUR = 3_600_000;
const tile = (w, h, more = {}) => ({ w, h, radius: 32, cx: w / 2, cy: h * 0.6, ...more });
const TILE = tile(400, 480);

describe('a direction on the edge', () => {
  it('meets the side it points to, at the inset', () => {
    expect(edgePoint(TILE, 13, 0)).toEqual({ x: expect.closeTo(200), y: expect.closeTo(13, 1) });
    expect(edgePoint(TILE, 13, 90)).toEqual({ x: expect.closeTo(387, 1), y: expect.closeTo(288) });
    expect(edgePoint(TILE, 13, 180)).toEqual({ x: expect.closeTo(200), y: expect.closeTo(467, 1) });
    expect(edgePoint(TILE, 13, 270).x).toBeCloseTo(13, 1);
  });

  it('stays on the ray from the house, in every size', () => {
    for (const frame of [tile(300, 700), tile(900, 260), tile(380, 380, { cx: 120, radius: 0 })]) {
      for (let angle = 0; angle < 360; angle += 7) {
        const { x, y } = edgePoint(frame, 13, angle);
        const seen = (Math.atan2(x - frame.cx, frame.cy - y) * 180) / Math.PI;
        expect(Math.abs(turnBetween(angle, seen))).toBeLessThan(0.1);
        expect(Math.min(x, frame.w - x, y, frame.h - y)).toBeGreaterThan(12.9);
      }
    }
  });
});

describe('the line of the day', () => {
  const path = [0, 1, 2].map((i) => ({ time: i * HOUR, angle: 90 + i * 60 }));
  const track = trackOf(TILE, 13, path);

  it('goes around the corners and keeps the time', () => {
    expect(track.length).toBeGreaterThan(50);
    track.slice(1).forEach((p, i) => expect(Math.hypot(p.x - track[i].x, p.y - track[i].y)).toBeLessThan(25));
    expect(track.at(-1).time).toBe(2 * HOUR);
    const half = pointAt(track, HOUR / 2);
    expect(half.x).toBeCloseTo(edgePoint(TILE, 13, 120).x, 0);
    expect(pointAt(track, -1)).toEqual(track[0]);
    expect(pointAt(track, 9 * HOUR)).toEqual(track.at(-1));
  });

  it('gives the time next to a finger', () => {
    const at = edgePoint(TILE, 13, 150);
    expect(timeNear(track, { x: at.x + 5, y: at.y - 30 }, 0) / HOUR).toBeCloseTo(1, 0);
    // Outside of the day it is the nearer end.
    expect(timeNear(track, { x: 390, y: 0 }, HOUR)).toBe(0);
    expect(timeNear([], at, 0)).toBeNull();
  });

  it('stays on its branch where the sun turns back', () => {
    const back = [90, 80, 90].map((angle, i) => ({ time: i * HOUR, angle }));
    const there = edgePoint(TILE, 13, 88);
    expect(timeNear(trackOf(TILE, 13, back), there, 0)).toBeLessThan(HOUR);
    expect(timeNear(trackOf(TILE, 13, back), there, 2 * HOUR)).toBeGreaterThan(HOUR);
  });
});

const far = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
/** The day somewhere: its line on a tile, and the runs of its two times. */
const dayAt = (frame, latitude, month, turn, sun = null) => {
  const start = Date.UTC(2026, month, 21);
  const day = sunDay(start + 12 * HOUR, start, start + 24 * HOUR, latitude, 0);
  if (day.rise === null) return null;
  const angles = day.path.map((p) => p.azimuth - turn);
  const track = trackOf(frame, 13, day.path.map((p, i) => ({ time: p.time, angle: angles[i] })));
  return { track, ends: endsOf(angles), runs: endRuns(frame, { inset: 13, inner: 28, ends: endsOf(angles), widths: [28, 28], sun }) };
};

describe('times of sunrise and sunset', () => {
  it('stand behind the ends of the line, never on it or on each other', () => {
    for (const latitude of [-65, -34, 0, 20, 47, 60, 64]) {
      for (const month of [0, 3, 5, 8, 11]) {
        for (const frame of [tile(290, 420), tile(374, 390), tile(700, 460), tile(374, 390, { radius: 12 })]) {
          for (const turn of [0, 36, 180]) {
            const found = dayAt(frame, latitude, month, turn);
            if (!found) continue;
            const where = [latitude, month, frame.w, turn];
            const [rise, set] = found.runs;
            expect([...where, rise.length, set.length]).toEqual([...where, 29, 29]);
            const near = (run) => Math.min(...run.flatMap((a) => found.track.map((b) => far(a, b))));
            expect([...where, near(rise) > 5, near(set) > 5]).toEqual([...where, true, true]);
            expect(Math.min(...rise.flatMap((a) => set.map((b) => far(a, b))))).toBeGreaterThan(8);
          }
        }
      }
    }
  });

  it('are in line with it, and read from left to right', () => {
    const { runs: [rise, set], track } = dayAt(TILE, 47, 11, 0);
    expect(Math.min(...rise.map((p) => far(p, track[0])))).toBeLessThan(9);
    expect(Math.min(...set.map((p) => far(p, track.at(-1))))).toBeLessThan(9);
    for (const { x, y } of [...rise, ...set]) expect(Math.min(x, 400 - x, y, 480 - y)).toBeCloseTo(13, 0);
    const [top] = dayAt(TILE, 60, 5, 0).runs;
    expect(top.at(-1).x).toBeGreaterThan(top[0].x);
  });

  it('move inside when the night is too short for both', () => {
    const { runs, ends } = dayAt(tile(290, 300), 65.6, 5, 0);
    expect(ends.free).toBeLessThan(40);
    for (const p of runs.flat()) expect(Math.min(p.x, 290 - p.x, p.y, 300 - p.y)).toBeGreaterThan(20);
  });

  it('make way for the moon', () => {
    const { runs: [, set] } = dayAt(TILE, 47, 11, 0);
    const moon = { ...set[14], w: 20, h: 20 };
    const { runs: [, moved] } = dayAt(TILE, 47, 11, 0, moon);
    expect(boxesOf(moved, 9).some((b) => hits(b, moon, 0))).toBe(false);
  });

  it('begin behind the turning point where the sun turns back', () => {
    // At 20° north in June it rises at 66°, moves on to 77° and passes in the north.
    const { ends } = dayAt(TILE, 20, 5, 0);
    expect(ends.sense).toBe(-1);
    expect(ends.rise).toBeGreaterThan(70);
  });
});

describe('the time beside the sun', () => {
  const place = (angle, blocks = [], frame = TILE) =>
    besideSun(frame, { inset: 13, spot: edgePoint(frame, 13, angle), ring: 10, w: 36, h: 11, blocks });

  it('is level on the inner side', () => {
    expect(place(180)).toMatchObject({ x: expect.closeTo(200, 0), y: expect.closeTo(480 - 30.5, 0), turn: 0 });
    expect(place(90)).toMatchObject({ x: expect.closeTo(400 - 43, 0), turn: 0 });
  });

  it('follows the edge beside a facade', () => {
    const wall = { x: 340, y: 288, w: 40, h: 300 };
    expect(place(90, [wall])).toMatchObject({ x: expect.closeTo(400 - 30.5, 0), turn: 90 });
    expect(place(270, [{ ...wall, x: 60 }]).turn).toBe(-90);
  });

  it('never leaves the inside of the line, nor covers the ring', () => {
    for (const frame of [TILE, tile(290, 420), tile(374, 390, { radius: 12 })]) {
      const content = { x: frame.w / 2, y: frame.h / 2, w: frame.w - 80, h: frame.h - 80 };
      for (let angle = 0; angle < 360; angle += 3) {
        const b = place(angle, [content], frame);
        const spot = edgePoint(frame, 13, angle);
        const [l, t] = [b.x - b.w / 2, b.y - b.h / 2];
        expect([angle, Math.min(l, frame.w - l - b.w, t, frame.h - t - b.h) > 14]).toEqual([angle, true]);
        expect(hits(b, content, 0)).toBe(false);
        expect(Math.hypot(Math.max(0, Math.abs(b.x - spot.x) - b.w / 2), Math.max(0, Math.abs(b.y - spot.y) - b.h / 2))).toBeGreaterThan(10);
      }
    }
  });
});
