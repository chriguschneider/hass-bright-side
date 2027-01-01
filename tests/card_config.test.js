// What the editor writes: only what differs from the automatic layout.
import { describe, expect, it } from 'vitest';
import {
  withFacade, withNewObstacle, withObstacle, withOptions, withoutLayout, withoutObstacle, withoutSurface,
  withPanel, withSettings, withSurface,
} from '../custom_components/bright_side/frontend/config.js';
import { layoutOf } from '../custom_components/bright_side/frontend/layout.js';
import { EAST_WEST, GABLE } from './card_plants.js';

const { surfaces } = GABLE;
const [south, north] = surfaces;
const base = { type: 'custom:bright-side-card' };
const move = (config, label, place) => withPanel(config, south, label, place, surfaces);

describe('panels', () => {
  it('stores a moved panel and forgets it when it comes back', () => {
    const moved = move(base, '2.3', [2, 2]);
    expect(moved).toEqual({ ...base, surfaces: { 'South roof': { panels: { 2.3: [2, 2] } } } });
    expect(move(moved, '2.3', [2, 3])).toEqual(base);
    expect(base).toEqual({ type: 'custom:bright-side-card' });
  });

  it('swaps two panels', () => {
    expect(move(base, '1.1', [2, 3]).surfaces['South roof'].panels).toEqual({ 1.1: [2, 3], 2.3: [1, 1] });
  });

  it('ignores a panel that is not there or does not move', () => {
    expect(move(base, '9.9', [1, 1])).toBe(base);
    expect(move(base, '1.1', [1, 1])).toBe(base);
  });
});

describe('surfaces', () => {
  it('stores settings and drops empty ones', () => {
    const set = withSurface(base, south, { columns: 3, mirror: true, move: [0, 0] }, surfaces);
    expect(set.surfaces).toEqual({ 'South roof': { columns: 3, mirror: true } });
    expect(withSurface(set, south, { columns: undefined, mirror: false }, surfaces)).toEqual(base);
  });

  it('brings the places back when the number typed is the old one again', () => {
    const before = { columns: 12, panels: { 2.3: [2, 5] } };
    const config = { ...base, surfaces: { 'South roof': before } };
    const type = (from, columns) => withSettings(from, south, { columns, mirror: false }, before, surfaces);
    const one = type(config, 1);
    expect(one.surfaces['South roof']).toEqual({ columns: 1 });
    expect(type(one, 12)).toEqual(config);
    expect(type(config, 12)).toBe(config);
    expect(type(one, 0)).toEqual(base);
    expect(type(config, 2.6).surfaces['South roof']).toEqual({ columns: 3 });
  });

  it('gives up places when the numbering changes', () => {
    const moved = move(withSurface(base, south, { move: [1, 0] }, surfaces), '2.3', [2, 2]);
    expect(withSurface(moved, south, { mirror: true }, surfaces).surfaces['South roof'].panels).toBeDefined();
    expect(withSurface(moved, south, { columns: 2 }, surfaces).surfaces['South roof']).toEqual({ columns: 2, move: [1, 0] });
  });

  it('writes under the key that is there, or the ID when names repeat', () => {
    const byId = { ...base, surfaces: { south_roof: { mirror: true } } };
    expect(withSurface(byId, south, { upright: true }, surfaces).surfaces).toEqual({ south_roof: { mirror: true, upright: true } });
    const twins = [south, { ...north, name: 'South roof' }];
    expect(Object.keys(withSurface(base, twins[1], { mirror: true }, twins).surfaces)).toEqual(['north_roof']);
  });

  it('takes the obstacles along when a surface goes back to automatic', () => {
    const chimney = (surface) => ({ type: 'chimney', surface, row: 1, column: 1, width: 1, height: 1 });
    const config = { ...base, surfaces: { 'South roof': { mirror: true } }, obstacles: [chimney('South roof'), chimney('North roof')] };
    expect(withoutSurface(config, south)).toEqual({ ...base, obstacles: [chimney('North roof')] });
    expect(withoutLayout({ ...config, title: 'Roof' })).toEqual({ ...base, title: 'Roof' });
  });
});

describe('obstacles', () => {
  const block = layoutOf(GABLE).blocks[0];
  it('adds, changes and removes them', () => {
    const one = withNewObstacle(base, block, 'dormer', surfaces);
    expect(one.obstacles).toEqual([{ type: 'dormer', surface: 'South roof', row: 2, column: 2, width: 1, height: 1 }]);
    expect(withObstacle(one, 0, { row: 1.5 }).obstacles[0].row).toBe(1.5);
    expect(withoutObstacle(one, 0)).toEqual(base);
  });
});

describe('a facade', () => {
  const [wall, other] = GABLE.facades.map((f) => ({ ...f, name: `${f.name} wall` }));

  it('is hidden by its ID and shown again, whatever was written', () => {
    const hidden = withFacade(base, wall, false);
    expect(hidden).toEqual({ ...base, hidden_facades: [wall.id] });
    expect(withFacade(hidden, wall, false)).toEqual(hidden);
    expect(withFacade(hidden, wall, true)).toEqual(base);
    expect(withFacade({ ...base, hidden_facades: [wall.name, other.id] }, wall, true)).toEqual({ ...base, hidden_facades: [other.id] });
  });

  it('comes back with everything else', () => {
    expect(withoutLayout({ ...withFacade(base, wall, false), rotate: 90 })).toEqual({ ...base, rotate: 90 });
  });
});

describe('options', () => {
  it('keeps only what is not the default', () => {
    expect(withOptions(base, { title: 'Roof', facades: false, numbers: true, look: 'home-assistant', rotate: 0 })).toEqual({ ...base, title: 'Roof', facades: false });
    expect(withOptions({ ...base, title: 'Roof', facades: false }, { title: '', facades: true })).toEqual(base);
    expect(withOptions(base, { look: 'bubble', rotate: 90 })).toEqual({ ...base, look: 'bubble', rotate: 90 });
  });
});

it('sets a plant numbered from 1 up right with the panels per row', () => {
  const [east] = EAST_WEST.surfaces;
  const config = withSurface(base, east, { columns: 3 }, EAST_WEST.surfaces);
  const [block] = layoutOf(EAST_WEST, config).blocks;
  expect(block.count).toEqual({ rows: 2, columns: 3 });
  expect(block.places.get('4')).toEqual([2, 1]);
});
