// The automatic layout (ADR-0011): right without anybody arranging anything.
import { describe, expect, it } from 'vitest';
import {
  gapOf, kindsOf, layoutOf, numbering, placesOf, shortLabel, sideOf, sunnySide, turnOf,
  BOTTOM, LEFT, RIGHT, TOP,
} from '../custom_components/bright_side/frontend/layout.js';
import { BARN, count, EAST_WEST, FLAT, GABLE, HIP, STRINGS } from './card_plants.js';

const places = (labels, columns) => Object.fromEntries(numbering(labels, columns));
const blocks = (plant, config) =>
  Object.fromEntries(layoutOf(plant, config).blocks.map((b) => [b.surface.name, b]));
/** Absolute middle of a panel in the picture. */
const middle = (block, label) => {
  const c = block.cells.find((k) => k.label === label);
  return { x: block.x + c.x + c.w / 2, y: block.y + c.y + c.h / 2 };
};
const overlap = (a, b) =>
  a.x < b.x + b.w - 0.01 && b.x < a.x + a.w - 0.01 && a.y < b.y + b.h - 0.01 && b.y < a.y + a.h - 0.01;

describe('numbering', () => {
  it('reads row and column, and keeps gaps', () => {
    expect(places(['1.1', '1.4', '2.1'])).toEqual({ 1.1: [1, 1], 1.4: [1, 4], 2.1: [2, 1] });
    expect(places(['A1', 'A2', 'B1'])).toEqual({ A1: [1, 1], A2: [1, 2], B1: [2, 1] });
    expect(places(['Row 1 2', 'Row 2 2'])).toEqual({ 'Row 1 2': [1, 2], 'Row 2 2': [2, 2] });
    // Inverter, string, panel: the string is the best guess for a row.
    expect(places(['1.1.1', '1.2.1'])).toEqual({ '1.1.1': [1, 1], '1.2.1': [2, 1] });
  });

  it('counts plain numbers through, with their gaps', () => {
    expect(places(['1', '4'])).toEqual({ 1: [1, 1], 4: [1, 4] });
    expect(places(count(6))['6']).toEqual([1, 6]);
    expect(places(['10', '9', '8'])).toEqual({ 8: [1, 1], 9: [1, 2], 10: [1, 3] });
  });

  it('breaks long rows evenly', () => {
    expect(places(count(12))['7']).toEqual([2, 1]);
    expect(places(count(20))['20']).toEqual([3, 6]);
    // One string of ten is wiring, not a row of ten.
    const string = count(10).map((n) => `1.${n}`);
    expect(places(string)['1.6']).toEqual([2, 1]);
  });

  it('does not take serial numbers and names for places', () => {
    expect(places(['48213377', '48213391'])).toEqual({ 48213377: [1, 1], 48213391: [1, 2] });
    expect(places(['7.90000001', '9.1'])).toEqual({ 7.90000001: [1, 1], 9.1: [1, 2] });
    expect(places(['left', 'right'])).toEqual({ left: [1, 1], right: [1, 2] });
  });

  it('never puts two panels on one place', () => {
    for (const labels of [['A 1.1', 'B 1.1', 'C'], ['01', '1'], ['a1', 'A1']]) {
      expect(new Set(Object.values(places(labels)).map(String)).size).toBe(labels.length);
    }
  });

  it('follows the panels per row somebody set', () => {
    expect(places(count(6), 3)['4']).toEqual([2, 1]);
    expect(places(['1.1', '1.2', '2.1'], 2)['2.1']).toEqual([2, 1]);
    expect(places([])).toEqual({});
  });
});

describe('sides of the house', () => {
  const roof = (azimuth, tilt = 30) => ({ azimuth, tilt, panels: [1] });

  it('puts the largest roof at the bottom when it faces the equator', () => {
    expect(turnOf(GABLE.surfaces, 50)).toBe(20);
    expect(sunnySide([roof(230)], 50)).toBe(230);
    expect(sunnySide([roof(10)], -34)).toBe(10);
    expect(sunnySide([roof(350)], -34)).toBe(350);
    expect(turnOf([], 50)).toBe(0);
  });

  it('takes the side of the house next to the equator for any other roof', () => {
    // East and west, a north roof in Europe, a south roof in Australia.
    expect(sunnySide(EAST_WEST.surfaces, 50) % 360).toBe(185);
    expect(sunnySide([roof(20)], 50) % 360).toBe(200);
    expect(sunnySide([roof(170)], -34) % 360).toBe(350);
    expect(sunnySide([roof(0, 3)], 50) % 360).toBe(180);
    // Without a place the house is taken to be in the north.
    expect(sunnySide([roof(20)], undefined) % 360).toBe(200);
  });

  it('believes a roof to either pole between the tropics', () => {
    expect(sunnySide([roof(0)], 5)).toBe(0);
    expect(sunnySide([roof(180)], -5)).toBe(180);
    expect(sunnySide([roof(90)], 5) % 360).toBe(180);
  });

  it('turns the house when somebody wants it otherwise', () => {
    const south = (rotate) => layoutOf(GABLE, { rotate }).blocks[0].side;
    expect([undefined, 90, 180, 270].map(south)).toEqual([BOTTOM, LEFT, TOP, RIGHT]);
  });

  it('finds the side of a direction', () => {
    expect([0, 90, 180, 270, 359].map((a) => sideOf(a, 0))).toEqual([TOP, RIGHT, BOTTOM, LEFT, TOP]);
    expect(sideOf(20, 20)).toBe(TOP);
    expect(sideOf(-80, 10)).toBe(LEFT);
  });

  it('takes a flat roof for the house when there is no other', () => {
    expect(kindsOf(GABLE.surfaces)).toEqual(['roof', 'roof', 'flat', 'wall']);
    expect(kindsOf(FLAT.surfaces)).toEqual(['roof', 'roof']);
  });
});

describe('automatic layout', () => {
  it('puts row 1 at the eaves on every side', () => {
    const house = blocks({
      surfaces: ['South', 'North', 'East', 'West'].map((name, i) => ({
        ...GABLE.surfaces[0], id: name, name, azimuth: [180, 0, 90, 270][i],
        panels: [{ label: '1.1' }, { label: '2.1' }, { label: '1.2' }],
      })),
      facades: [],
    });
    expect(middle(house.South, '1.1').y).toBeGreaterThan(middle(house.South, '2.1').y);
    expect(middle(house.North, '1.1').y).toBeLessThan(middle(house.North, '2.1').y);
    expect(middle(house.East, '1.1').x).toBeGreaterThan(middle(house.East, '2.1').x);
    expect(middle(house.West, '1.1').x).toBeLessThan(middle(house.West, '2.1').x);
    // Column 1 is on the left, or at the top where the rows stand upright.
    expect(middle(house.South, '1.1').x).toBeLessThan(middle(house.South, '1.2').x);
    expect(middle(house.East, '1.1').y).toBeLessThan(middle(house.East, '1.2').y);
  });

  it('puts roofs around the ridge, walls outside, flat ones to the right', () => {
    const b = blocks(GABLE);
    expect(b['North roof'].y).toBeLessThan(b['South roof'].y);
    expect(b.Balcony.y).toBeGreaterThan(b['South roof'].y);
    expect(b.Garage.x).toBeGreaterThan(b['South roof'].x + b['South roof'].w);
  });

  /** What is wrong with a drawing: overlaps and parts outside of its box. */
  const faults = ({ blocks: all, bars, box }) => {
    const parts = [...all, ...bars];
    const found = [];
    parts.forEach((a, i) => {
      for (const b of parts.slice(i + 1)) if (overlap(a, b)) found.push('overlap');
      if (a.x < box.x - 0.01 || a.y + a.h > box.y + box.h + 0.01) found.push('outside of the box');
    });
    for (const b of all) {
      b.cells.forEach((c, i) => {
        if (c.x < 0 || c.x + c.w > b.w + 0.01 || c.y + c.h > b.h + 0.01) found.push('panel outside');
        for (const d of b.cells.slice(i + 1)) if (overlap(c, d)) found.push('panels overlap');
      });
    }
    return found;
  };

  it.each(Object.entries({ GABLE, EAST_WEST, HIP, FLAT, STRINGS, BARN }))(
    'draws %s without overlaps and inside of its box',
    (_, plant) => expect(faults(layoutOf(plant))).toEqual([]),
  );

  it('leaves room for the names in the editor', () => {
    expect(faults(layoutOf(GABLE, {}, { names: true }))).toEqual([]);
    const heights = (names) => layoutOf(GABLE, {}, { names }).blocks.map((b) => b.h);
    heights(false).forEach((h, i) => expect(heights(true)[i]).toBe(h + 12));
  });

  it('sees the sun from the middle of roofs and walls', () => {
    const { house, blocks: all } = layoutOf(GABLE);
    const garage = all.find((b) => b.kind === 'flat');
    expect(house.x + house.w).toBeLessThan(garage.x);
  });

  it('draws any plant without overlaps', () => {
    // A small generator with a fixed start: the same plants on every run.
    let seed = 1;
    const below = (n) => {
      seed = (seed * 48271) % 2147483647;
      return seed % n;
    };
    for (let k = 0; k < 500; k++) {
      const part = (i) => ({ id: `s${i}`, name: `S${i}`, azimuth: below(360) });
      const plant = {
        surfaces: Array.from({ length: 1 + below(6) }, (_, i) => ({
          ...part(i),
          tilt: [0, 10, 30, 45, 90][below(5)],
          peak_power: 400,
          panels: count([0, 1, 4, 9, 24][below(5)]).map((label) => ({ label })),
        })),
        facades: Array.from({ length: below(5) }, (_, i) => part(i)),
      };
      expect([k, ...faults(layoutOf(plant, {}, { latitude: below(180) - 90, names: k % 2 === 1 }))]).toEqual([k]);
    }
  });

  it('keeps the end of a label that is too long', () => {
    expect(shortLabel('4.4', 52)).toBe('4.4');
    const short = shortLabel('HV2140012345', 52);
    expect(short).toMatch(/^….*2345$/);
    expect(short.length).toBeLessThan(10);
  });

  it('keeps a missing panel as a gap', () => {
    const { places: at, count: size } = blocks(GABLE)['South roof'];
    expect(at.get('2.3')).toEqual([2, 3]);
    expect(size).toEqual({ rows: 2, columns: 3 });
  });

  it('shows a surface without panel sensors as one field', () => {
    expect(blocks(STRINGS)['South string'].cells).toHaveLength(1);
    expect(blocks(STRINGS)['South string'].cells[0].label).toBeNull();
  });

  it('draws a bar per facade, and none when they are switched off', () => {
    expect(layoutOf(GABLE).bars.map((b) => b.side)).toEqual([BOTTOM, RIGHT]);
    expect(layoutOf(GABLE, { facades: false }).bars).toEqual([]);
  });

  it('draws something for a plant that has only facades', () => {
    expect(layoutOf({ surfaces: [], facades: GABLE.facades }).bars).toHaveLength(2);
    expect(layoutOf({ surfaces: [], facades: [] }).box.w).toBeGreaterThan(0);
  });
});

describe('facades in the editor', () => {
  const EDITOR = { names: true, spots: true, around: 45 };
  const edit = (plant, config = {}, latitude = 51.5) => layoutOf(plant, config, { latitude, ...EDITOR });
  const walls = (...azimuths) => azimuths.map((azimuth, i) => ({ id: `w${i}`, name: `Wall ${i}`, azimuth, tilt: 90 }));

  it('offers a place on every side without one, and nowhere on a card', () => {
    const { spots, bars } = edit(GABLE);
    expect(bars.map((b) => b.side)).toEqual([BOTTOM, RIGHT]);
    expect(spots.map(({ side, azimuth }) => [side, azimuth])).toEqual([[TOP, 20], [LEFT, 290]]);
    expect(layoutOf(GABLE, {}, { latitude: 51.5 }).spots).toEqual([]);
    expect(edit({ ...GABLE, facades: walls(20, 110, 200, 290) }).spots).toEqual([]);
  });

  it('knows the direction of every side, wherever the house stands and however it is turned', () => {
    for (const latitude of [51.5, -33, 5]) {
      for (const azimuth of [0, 37.5, 90, 180, 225, 315, 359.6]) {
        for (const rotate of [0, 90, 180, 270]) {
          const plant = { surfaces: [{ ...GABLE.surfaces[0], azimuth }], facades: [] };
          const { spots } = edit(plant, { rotate }, latitude);
          expect(spots.map((s) => s.side)).toEqual([TOP, RIGHT, BOTTOM, LEFT]);
          // A facade added there lands exactly there.
          const added = edit({ ...plant, facades: walls(...spots.map((s) => s.azimuth)) }, { rotate }, latitude);
          expect(added.bars.map((b) => b.side)).toEqual([TOP, RIGHT, BOTTOM, LEFT]);
          for (const s of spots) expect(Number.isInteger(s.azimuth) && s.azimuth >= 0 && s.azimuth < 360).toBe(true);
        }
      }
    }
    const south = { surfaces: [{ ...GABLE.surfaces[0], azimuth: 0 }], facades: [] };
    expect(edit(south, {}, -33).spots.find((s) => s.side === BOTTOM).azimuth).toBe(0);
  });

  it('takes a hidden facade out of the card, and keeps it in the editor', () => {
    for (const key of ['south', 'South wall']) {
      const plant = { ...GABLE, facades: [{ ...GABLE.facades[0], name: 'South wall' }, GABLE.facades[1]] };
      const config = { hidden_facades: [key] };
      expect(layoutOf(plant, config).bars.map((b) => b.facade.id)).toEqual(['east']);
      const { bars, spots } = edit(plant, config);
      expect(bars.map((b) => [b.facade.id, b.hidden])).toEqual([['south', true], ['east', false]]);
      expect(spots.map((s) => s.side)).toEqual([TOP, LEFT]);
    }
  });

  it('moves the next one closer when one is hidden', () => {
    const plant = { ...GABLE, facades: walls(200, 200) };
    const [inner] = layoutOf(plant).bars;
    expect(layoutOf(plant, { hidden_facades: ['w0'] }).bars).toMatchObject([{ facade: { id: 'w1' }, y: inner.y }]);
  });

  it('covers neither the house nor another bar, and leaves room around every surface', () => {
    const { bars, spots, house, blocks: all, box } = edit({ ...GABLE, facades: walls(200, 200, 110) });
    const things = [house, ...bars, ...spots];
    const apart = (a, b) => a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y;
    things.forEach((a, i) => things.slice(i + 1).forEach((b) => expect(apart(a, b)).toBe(true)));
    for (const b of all) {
      expect(b.x - box.x).toBeGreaterThanOrEqual(45);
      expect(box.y + box.h - b.y - b.h).toBeGreaterThanOrEqual(45);
    }
  });

  it('shows neither bars nor places when the facades are switched off', () => {
    expect(edit(GABLE, { facades: false })).toMatchObject({ bars: [], spots: [] });
  });
});

describe('changes of the owner', () => {
  const south = GABLE.surfaces[0];

  it('finds a surface by its name or its ID', () => {
    for (const key of ['South roof', 'south_roof']) {
      const b = blocks(GABLE, { surfaces: { [key]: { move: [1, 2] } } })['South roof'];
      expect(b.x - blocks(GABLE)['South roof'].x).toBe(45);
      expect(b.y - blocks(GABLE)['South roof'].y).toBe(74);
    }
  });

  it('moves one surface and leaves the others', () => {
    const before = blocks(GABLE);
    const after = blocks(GABLE, { surfaces: { 'South roof': { move: [3, 0] } } });
    for (const name of ['North roof', 'Garage', 'Balcony']) {
      expect([after[name].x, after[name].y]).toEqual([before[name].x, before[name].y]);
    }
  });

  it('mirrors, counts from the ridge and swaps rows and columns', () => {
    const at = (changes, label) => middle(blocks(GABLE, { surfaces: { 'South roof': changes } })['South roof'], label);
    expect(at({ mirror: true }, '1.1').x).toBeGreaterThan(at({ mirror: true }, '1.3').x);
    expect(at({ from_ridge: true }, '1.1').y).toBeLessThan(at({ from_ridge: true }, '2.1').y);
    expect(placesOf(south, { column_first: true }).get('2.3')).toEqual([3, 2]);
  });

  it('turns the numbering back and forth for any region', () => {
    for (const plant of [GABLE, HIP]) {
      for (const changes of [{}, { mirror: true }, { from_ridge: true }, { mirror: true, from_ridge: true }]) {
        const config = { surfaces: Object.fromEntries(plant.surfaces.map((s) => [s.name, changes])) };
        for (const b of Object.values(blocks(plant, config))) {
          for (const [row, column, height, width] of [[1, 1, 1, 1], [1.5, 2, 0.5, 2], [0, -1, 2, 1]]) {
            const { x, y } = b.toGrid(row, column, height, width);
            expect(b.fromGrid(x, y, height, width)).toEqual([row, column]);
          }
        }
      }
    }
  });

  it('keeps a moved panel where it is when others come and go', () => {
    const changes = { panels: { 2.3: [2, 2], gone: [9, 9] } };
    expect(placesOf(south, changes).get('2.3')).toEqual([2, 2]);
    const more = { ...south, panels: [...south.panels, { label: '2.2' }] };
    const at = placesOf(more, changes);
    expect(at.get('2.3')).toEqual([2, 2]);
    expect(at.get('2.2')).toEqual([3, 1]);
    expect(new Set([...at.values()].map(String)).size).toBe(6);
  });

  it('makes room for an obstacle beyond the panels', () => {
    const chimney = { type: 'chimney', surface: 'North roof', row: 2, column: 1.5, width: 1, height: 1 };
    const b = blocks(GABLE, { obstacles: [chimney] })['North roof'];
    expect(b.count).toEqual({ rows: 2, columns: 2 });
    expect(b.obstacles[0].x).toBeGreaterThan(b.cells[0].x);
  });

  it('finds the largest gap for a dormer', () => {
    const plan = { ...south, panels: ['1.1', '1.4', '2.1', '2.4', '3.1', '3.2', '3.3', '3.4'].map((label) => ({ label })) };
    const b = blocks({ surfaces: [plan], facades: [] })['South roof'];
    expect(gapOf(b, 2, 2, true)).toEqual({ row: 1, column: 2, width: 2, height: 2 });
    expect(gapOf(b, 1, 1, false)).toEqual({ row: 1, column: 2, width: 1, height: 1 });
    expect(gapOf(blocks(BARN).Barn, 1, 1, false)).toEqual({ row: 6, column: 1, width: 1, height: 1 });
  });
});
