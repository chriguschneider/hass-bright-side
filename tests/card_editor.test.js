// The visual editor without a screen: what dragging, tapping and the arrow keys
// write, and who hears about it.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BrightSideCardEditor } from '../custom_components/bright_side/frontend/bright-side-card-editor.js';
import { layoutOf, STEP } from '../custom_components/bright_side/frontend/layout.js';
import { GABLE } from './card_plants.js';
import { fakeDom, FakeElement } from './fake_dom.js';

const base = { type: 'custom:bright-side-card' };
const chimney = (surface) => ({ type: 'chimney', surface, row: 1, column: 1, width: 1, height: 1 });
const panel = (label, surface = 'south_roof') => ({ kind: 'panel', surface, label });
const roof = { kind: 'surface', surface: 'south_roof' };

/** An editor that lays out but does not draw. `told` collects its events. */
function editorWith(config = {}, { arrangement = {}, arrangeOnly = false } = {}) {
  const editor = new BrightSideCardEditor();
  const told = [];
  Object.assign(editor, {
    arrangeOnly,
    _plant: { ...GABLE, arrangement },
    _hass: { user: { is_admin: true } },
    classList: { toggle: vi.fn() },
    _panel: { scrollIntoView: vi.fn(), querySelector: () => ({ focus: vi.fn() }) },
    _render: () => (editor._layout = layoutOf(editor._plant, editor._shown, { latitude: 50, names: true, spots: true, around: STEP.x })),
    dispatchEvent: (event) => told.push(event),
  });
  editor.setConfig({ ...base, ...config });
  return { editor, told, saved: () => told.at(-1)?.detail.config };
}

/** A key pressed on an item of the picture. */
function press(editor, item, key) {
  const event = {
    key, preventDefault: vi.fn(),
    target: { closest: (wanted) => (wanted === '[data-focus]' && item ? { dataset: { focus: JSON.stringify(item) } } : null) },
  };
  editor._key(event);
  return event;
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

it('is dark and light with Home Assistant, also while it is open', () => {
  const { editor } = editorWith();
  for (const darkMode of [true, false, true]) {
    editor.hass = { ...editor._hass, themes: { darkMode } };
    expect(editor.classList.toggle).toHaveBeenLastCalledWith('dark', darkMode);
  }
});

describe('letting go', () => {
  it('drops inside of the picture; outside it was a change of mind, but not for a surface', () => {
    const { editor, told } = editorWith();
    editor._picture = { root: { getBoundingClientRect: () => ({ left: 0, right: 100, top: 0, bottom: 100 }) } };
    const letGo = (item, clientX) => {
      editor._drag = { id: 1, item, element: {}, by: { x: STEP.x, y: 0 } };
      editor._up({ pointerId: 1, clientX, clientY: 50 });
      expect(editor._drag).toBeNull();
      return told.splice(0).length;
    };
    expect(letGo(panel('1.1'), 50)).toBe(1);
    expect(letGo(panel('1.1'), 150)).toBe(0);
    expect(letGo(roof, 150)).toBe(1);
  });
});

describe('what is saved', () => {
  it('goes to Home Assistant, out of every shadow', () => {
    const { editor, told, saved } = editorWith({ title: 'Roof' });
    editor._arrange({ ...editor._shown, rotate: 90 });
    expect(told).toHaveLength(1);
    expect(told[0]).toMatchObject({ type: 'config-changed', bubbles: true, composed: true });
    expect(saved()).toEqual({ ...base, title: 'Roof', rotate: 90 });
    expect(editor._config).toBe(saved());
    // Handed back by the dialog, it is nothing new.
    editor._chosen = roof;
    editor._drag = {};
    editor.setConfig(saved());
    expect(editor._drag).toEqual({});
  });

  it('starts from the arrangement of the house, and can be automatic against it', () => {
    const arrangement = { surfaces: { north_roof: { mirror: true } } };
    const { editor, saved } = editorWith({}, { arrangement });
    editor._drop(roof, { x: STEP.x, y: 0 });
    expect(saved()).toEqual({ ...base, surfaces: { north_roof: { mirror: true }, south_roof: { move: [1, 0] } } });
    editor._arrange(base);
    expect(saved()).toEqual({ ...base, surfaces: {} });
    // The page edits the house itself: there automatic is nothing at all.
    const page = editorWith({}, { arrangement, arrangeOnly: true });
    page.editor._arrange({});
    expect(page.saved()).toEqual({});
  });

  it('is written by ID from the first change on, and not twice', () => {
    const { editor, told, saved } = editorWith({
      surfaces: { 'South roof': { mirror: true }, 'North roof': { upright: true } }, obstacles: [chimney('North roof')],
    });
    expect(told).toEqual([]);
    editor._drop(roof, { x: 2 * STEP.x, y: -STEP.y });
    expect(saved()).toEqual({
      ...base,
      surfaces: { south_roof: { mirror: true, move: [2, -1] }, north_roof: { upright: true } },
      obstacles: [chimney('north_roof')],
    });
    // A new name takes nothing away.
    const renamed = { ...GABLE, surfaces: GABLE.surfaces.map((s) => ({ ...s, name: `${s.name} 2` })) };
    expect(layoutOf(renamed, saved()).blocks.map((b) => b.move)).toEqual(layoutOf(GABLE, saved()).blocks.map((b) => b.move));
    editor._changeGeneral({ title: 'Roof' });
    expect(saved().title).toBe('Roof');
  });

  it('comes from the form of one area, and leaves the others as they are', () => {
    const { editor, saved } = editorWith({ rotate: 90, title: 'Roof', numbers: false });
    editor._changeGeneral({ look: 'bubble', title: 'House' });
    expect(saved()).toEqual({ ...base, rotate: 90, title: 'House', numbers: false, look: 'bubble' });
    editor._changeGeneral({ rotate: '0' });
    expect(saved()).toEqual({ ...base, title: 'House', numbers: false, look: 'bubble' });
  });

  it('can be undone once something was taken away, until the next change', () => {
    const config = { obstacles: [chimney('south_roof')] };
    const { editor } = editorWith(config);
    const before = editor._config;
    editor._arrange({ ...base }, 'Chimney removed.');
    expect(editor._undone).toEqual({ text: 'Chimney removed.', config: before });
    editor._changeGeneral({ title: 'Roof' });
    expect(editor._undone).toBeNull();
  });
});

describe('dragging', () => {
  it('puts a panel on the place under it, and swaps when one is there', () => {
    const { editor, saved } = editorWith();
    // To the right of 2.1 there is none; 2.3 is beyond the gap.
    editor._drop(panel('2.1'), { x: STEP.x * 1.1, y: 3 });
    expect(saved().surfaces).toEqual({ south_roof: { panels: { 2.1: [2, 2] } } });
    expect(editor._chosen).toBeNull();
    editor._drop(panel('1.1'), { x: STEP.x, y: 0 });
    expect(saved().surfaces.south_roof.panels).toEqual({ 1.1: [1, 2], 1.2: [1, 1], 2.1: [2, 2] });
  });

  it('takes a panel one place beyond the others, and no further', () => {
    const { editor, saved } = editorWith();
    editor._drop(panel('1.3'), { x: 50 * STEP.x, y: 0 });
    expect(saved().surfaces.south_roof.panels).toEqual({ 1.3: [1, 4] });
    // Row 2 lies above row 1.
    editor._drop(panel('2.1'), { x: 0, y: -50 * STEP.y });
    expect(saved().surfaces.south_roof.panels['2.1']).toEqual([3, 1]);
  });

  it('moves a surface by halves and keeps it chosen', () => {
    const { editor, saved } = editorWith({ surfaces: { south_roof: { move: [1, 1] } } });
    editor._drop(roof, { x: 0.6 * STEP.x, y: -0.9 * STEP.y });
    expect(saved().surfaces.south_roof.move).toEqual([1.5, 0]);
    expect(editor._chosen).toBe(roof);
    editor._drop(roof, { x: -1.5 * STEP.x, y: 0 });
    expect(saved()).toEqual(base);
  });

  it('moves an obstacle by halves', () => {
    const { editor, saved } = editorWith({ obstacles: [chimney('north_roof'), chimney('south_roof')] });
    editor._drop({ kind: 'obstacle', index: 1 }, { x: 0.5 * STEP.x, y: -STEP.y });
    expect(saved().obstacles).toEqual([chimney('north_roof'), { ...chimney('south_roof'), row: 2, column: 1.5 }]);
  });
});

describe('the keys', () => {
  it('move only what is chosen', () => {
    const { editor, told, saved } = editorWith();
    expect(press(editor, panel('2.3'), 'ArrowLeft').preventDefault).not.toHaveBeenCalled();
    expect(told).toEqual([]);
    expect(press(editor, panel('2.3'), 'Enter').preventDefault).toHaveBeenCalled();
    expect(editor._chosen).toEqual(panel('2.3'));
    expect(press(editor, panel('2.3'), 'ArrowLeft').preventDefault).toHaveBeenCalled();
    expect(saved().surfaces.south_roof.panels).toEqual({ 2.3: [2, 2] });
    // Down in the picture is towards the eaves, where row 1 is.
    press(editor, panel('2.3'), 'ArrowDown');
    expect(saved().surfaces.south_roof.panels).toEqual({ 2.3: [1, 2], 1.2: [2, 2] });
    press(editor, panel('2.3'), 'x');
    press(editor, null, 'ArrowDown');
    expect(told).toHaveLength(2);
  });

  it('move surfaces and obstacles by halves', () => {
    const { editor, saved } = editorWith({ obstacles: [chimney('south_roof')] });
    press(editor, roof, ' ');
    press(editor, roof, 'ArrowUp');
    expect(saved().surfaces.south_roof.move).toEqual([0, -0.5]);
    const item = { kind: 'obstacle', index: 0 };
    press(editor, item, ' ');
    press(editor, item, 'ArrowRight');
    expect(saved().obstacles[0]).toMatchObject({ row: 1, column: 1.5 });
  });

  it('leave a facade where its direction puts it', () => {
    const { editor, told } = editorWith();
    const wall = { kind: 'facade', id: 'south' };
    press(editor, wall, 'Enter');
    expect(editor._chosen).toEqual(wall);
    expect(press(editor, wall, 'ArrowLeft').preventDefault).not.toHaveBeenCalled();
    expect(told).toEqual([]);
  });
});

describe('tapping', () => {
  it('chooses, and the second time lets go', () => {
    const { editor, told } = editorWith();
    editor._tap(panel('1.1'));
    expect(editor._chosen).toEqual(panel('1.1'));
    editor._tap(panel('1.1'));
    expect(editor._chosen).toBeNull();
    editor._tap(panel('1.1'));
    editor._tap(null);
    expect(editor._chosen).toBeNull();
    expect(told).toEqual([]);
  });

  it('puts the chosen panel on a free place or swaps it', () => {
    const { editor, saved } = editorWith();
    editor._tap(panel('2.3'));
    editor._tap({ kind: 'slot', place: [2, 2] });
    expect(saved().surfaces.south_roof.panels).toEqual({ 2.3: [2, 2] });
    expect(editor._chosen).toBeNull();
    editor._tap(panel('2.3'));
    editor._tap(panel('1.1'));
    expect(saved().surfaces.south_roof.panels).toEqual({ 2.3: [1, 1], 1.1: [2, 2] });
  });

  it('does not swap between two surfaces', () => {
    const { editor, told } = editorWith();
    editor._tap(panel('1.1'));
    editor._tap(panel('1.1', 'north_roof'));
    expect(editor._chosen).toEqual(panel('1.1', 'north_roof'));
    expect(told).toEqual([]);
  });

  it('brings the settings of a facade into view', () => {
    const { editor } = editorWith();
    editor._tap({ kind: 'facade', id: 'south' });
    vi.runAllTimers();
    expect(editor._panel.scrollIntoView).toHaveBeenCalled();
  });
});

describe('a house that lacks a facade', () => {
  beforeEach(() => fakeDom(vi));
  afterEach(() => vi.unstubAllGlobals());

  /** Every element in `element`, itself too. */
  const all = (element) => [element, ...(element.children ?? []).flatMap((child) => (child instanceof FakeElement ? all(child) : []))];

  it.each([['on the page', true], ['in the editor of the card', false]])('is drawn %s, with room to add one', (_, arrangeOnly) => {
    const editor = new BrightSideCardEditor();
    const root = new FakeElement('root');
    Object.assign(editor, {
      arrangeOnly,
      _plant: { ...GABLE, arrangement: {} },
      _hass: { user: { is_admin: true }, config: { latitude: 50 } },
      attachShadow: () => (editor.shadowRoot = root),
      // Nothing is laid out here, so there is no width to fit into.
      _fit: () => {},
    });
    editor.setConfig(base);
    const items = all(root).filter((e) => e.dataset.focus).map((e) => JSON.parse(e.dataset.focus));
    const of = (kind) => items.filter((item) => item.kind === kind);
    expect(of('panel')).toHaveLength(GABLE.surfaces.reduce((sum, s) => sum + s.panels.length, 0));
    expect(of('facade')).toHaveLength(GABLE.facades.length);
    expect(of('spot')).toHaveLength(4 - GABLE.facades.length);
  });
});
