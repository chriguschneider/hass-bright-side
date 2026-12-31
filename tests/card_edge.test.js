// The edge of the tile: where the sun stands, and what is written beside it.
import { describe, expect, it } from 'vitest';
import { sunDay } from '../custom_components/bright_side/frontend/day.js';
import { edgePoint, pointAt, timeNear, timePlace, trackOf, turnBetween } from '../custom_components/bright_side/frontend/edge.js';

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

describe('times of sunrise and sunset', () => {
  const box = (p) => ({ x: p.x, y: p.y, w: p.w, h: p.h });
  const apart = (a, b) => Math.abs(a.x - b.x) >= (a.w + b.w) / 2 || Math.abs(a.y - b.y) >= (a.h + b.h) / 2;
  const places = (frame, track, ends, letters) => {
    const taken = [...letters];
    return ends.map(([angle, away]) => {
      const place = timePlace(frame, { inset: 13, inner: 28, angle, away, w: 28, h: 11, taken, track });
      if (place) taken.push(place);
      return place;
    });
  };

  it('never cover a letter, the line, the content or each other', () => {
    for (const latitude of [-65, -34, 0, 20, 47, 60, 64, 66]) {
      for (const month of [0, 3, 5, 8, 11]) {
        const start = Date.UTC(2026, month, 21);
        const sun = sunDay(start + 12 * HOUR, start, start + 24 * HOUR, latitude, 0);
        if (sun.rise === null) continue;
        for (const frame of [tile(290, 420), tile(374, 390), tile(700, 460), tile(374, 390, { radius: 12 })]) {
          for (const turn of [0, 36, 180]) {
            const track = trackOf(frame, 13, sun.path.map((p) => ({ time: p.time, angle: p.azimuth - turn })));
            const letters = [0, 90, 180, 270].map((a) => ({ ...edgePoint(frame, 28, a - turn), w: 10, h: 10 }));
            const sense = latitude > 23 ? 1 : -1;
            const [first, last] = [sun.path[0], sun.path.at(-1)].map((p) => p.azimuth - turn);
            const found = places(frame, track, [[first, -sense], [last, sense]], letters).filter(Boolean);
            const all = [...letters, ...found.map(box)];
            const wrong = all.flatMap((a, i) => all.slice(i + 1).filter((b) => !apart(a, b)));
            expect([latitude, month, frame.w, turn, wrong]).toEqual([latitude, month, frame.w, turn, []]);
            for (const p of found) {
              const depth = p.flat ? Math.min(p.y, frame.h - p.y) + p.h / 2 : Math.min(p.x, frame.w - p.x) + p.w / 2;
              expect(depth).toBeLessThan(38);
            }
          }
        }
      }
    }
  });

  it('continue the line where there is room', () => {
    const track = trackOf(TILE, 13, [{ time: 0, angle: 120 }, { time: HOUR, angle: 240 }]);
    const [rise, set] = places(TILE, track, [[120, -1], [240, 1]], []);
    expect(rise.y).toBeLessThan(track[0].y);
    expect(set.x).toBeLessThan(track.at(-1).x + 28);
  });

  it('are left out where there is none', () => {
    const ring = Array.from({ length: 360 }, (_, angle) => ({ time: angle, angle }));
    const everywhere = [{ x: 200, y: 240, w: 400, h: 480 }];
    expect(places(TILE, trackOf(TILE, 13, ring), [[0, -1]], everywhere)).toEqual([null]);
  });
});
