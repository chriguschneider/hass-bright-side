// The roofs and the facades in the setup: what is asked before something learned
// is lost, what is sent through the dialogs of Home Assistant, and what is said
// when it is not taken. What those dialogs do with it is in test_page_surfaces.py.
import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BrightSidePage, placeOf } from '../custom_components/bright_side/frontend/bright-side-page.js';
import { SurfacesArea } from '../custom_components/bright_side/frontend/page-surfaces.js';
import { Arrange } from '../custom_components/bright_side/frontend/page-arrange.js';
import { pageTextFor } from '../custom_components/bright_side/frontend/page-text.js';
import { fakeDom, FakeElement } from './fake_dom.js';

const FLOW = 'config/config_entries/subentries/flow';
const STRINGS = JSON.parse(readFileSync(new URL('../custom_components/bright_side/strings.json', import.meta.url), 'utf8'));
const words = pageTextFor('en');
const settle = () => vi.advanceTimersByTimeAsync(0);

beforeEach(() => {
  vi.useFakeTimers({ now: Date.UTC(2026, 5, 15, 12) });
  fakeDom(vi);
  vi.stubGlobal('CSS', { escape: String });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const meter = (id, friendly_name) => ({ entity_id: id, state: '262', attributes: { friendly_name, device_class: 'power', unit_of_measurement: 'W' } });
const roof = (id, name, sensors, more) => ({
  id, name, azimuth: 190, tilt: 35, peak_power: 1200, power: null,
  panels: sensors.map((power, i) => ({ label: `1.${i + 1}`, power })), ...more,
});
const plain = ({ name, azimuth, tilt }) => ({ name, azimuth, tilt });

/** A Home Assistant that stores roofs and facades through the dialogs of the integration, as config_flow.py does. */
function house({ surfaces = [roof('south', 'South roof', ['sensor.a', 'sensor.b', 'sensor.c'])], facades = [{ id: 'wall', name: 'West wall', azimuth: 280, tilt: 90 }], arrangement = {}, thing } = {}) {
  const made = { plant: { entry_id: 'plant', surfaces, facades, arrangement }, open: new Map(), sent: [], left: [] };
  const list = (kind) => made.plant[kind === 'surface' ? 'surfaces' : 'facades'];
  const form = (flow_id, step_id, values, errors, description_placeholders) => ({
    type: 'form', flow_id, step_id, errors, description_placeholders,
    data_schema: Object.entries(values).map(([name, value]) => ({ name, ...(value === undefined ? {} : { description: { suggested_value: value } }) })),
  });
  let count = 0;
  const store = ({ kind, item, data }, answers = {}) => {
    const id = item?.id ?? `new${count}`;
    const old = new Map(item?.panels?.map((p) => [p.power, p]));
    const next = kind === 'facade' ? { id, ...data } : {
      ...roof(id, data.name, []), ...plain(data), peak_power: data.peak_power, power: data.panel_entities.length ? null : data.power_entity,
      panels: data.panel_entities.map((power) => old.get(power) ?? (old.has(answers[power]) ? { ...old.get(answers[power]), power } : { label: `new ${power}`, power })),
    };
    const key = kind === 'surface' ? 'surfaces' : 'facades';
    made.plant = { ...made.plant, [key]: [...list(kind).filter((i) => i.id !== id), next] };
    return item ? { type: 'abort', reason: 'reconfigure_successful' } : { type: 'create_entry' };
  };
  const callApi = vi.fn(async (method, url, data) => {
    const id = url.split('/').at(-1);
    if (method === 'DELETE') return void made.open.delete(id);
    if (url === FLOW) {
      const [, kind] = data.handler;
      const item = list(kind).find((i) => i.id === data.subentry_id);
      const given = kind === 'facade' ? { name: item?.name, azimuth: item?.azimuth, tilt: item?.tilt ?? 90 } : {
        name: item?.name, azimuth: item?.azimuth, tilt: item?.tilt, peak_power: item?.peak_power, panel_entities: item?.panels.map((p) => p.power) ?? [],
        power_entity: item?.power ?? undefined, efficiency: 90,
      };
      made.open.set(`f${++count}`, { kind, item });
      return form(`f${count}`, item ? 'reconfigure' : 'user', given);
    }
    const flow = made.open.get(id);
    const values = JSON.parse(JSON.stringify(data));
    made.sent.push(values);
    if (flow.data) {
      const taken = Object.values(values).filter((v) => v !== 'new');
      if (new Set(taken).size < taken.length) return { ...flow.asks, errors: { base: 'replaced_twice' } };
      made.open.delete(id);
      return store(flow, values);
    }
    if (flow.kind === 'surface') {
      const refused = values.peak_power < 50 ? { peak_power: 'peak_power_too_small' }
        : !values.panel_entities?.length && !values.power_entity ? { base: 'no_power' }
        : values.panel_entities.includes('sensor.taken') ? { panel_entities: 'panel_in_use' } : null;
      if (refused) return form(id, flow.item ? 'reconfigure' : 'user', values, refused, { detail: 'sensor.taken (Garage)' });
      const before = flow.item?.panels.map((p) => p.power) ?? [];
      const added = values.panel_entities.filter((e) => !before.includes(e));
      const gone = before.filter((e) => !values.panel_entities.includes(e));
      if (added.length && gone.length) {
        const options = ['new', ...gone].map((value) => ({ value, label: value }));
        const asks = { type: 'form', flow_id: id, step_id: 'replace', errors: {}, data_schema: added.map((name) => ({ name, default: 'new', selector: { select: { options } } })) };
        Object.assign(flow, { data: values, asks });
        return asks;
      }
    }
    made.open.delete(id);
    return store({ ...flow, data: values });
  });
  const texts = (key, values) => key.replace('component.bright_side.', '').split('.').reduce((t, k) => t?.[k], STRINGS)?.replace('{detail}', values.detail);
  made.ws = vi.fn(async (message) => {
    if (message.type === 'bright_side/layout') return structuredClone(made.plant);
    if (message.type === 'bright_side/arrangement/set') made.plant = { ...made.plant, arrangement: message.arrangement };
    if (message.type === 'config_entries/subentries/delete') {
      made.plant = { ...made.plant, surfaces: made.plant.surfaces.filter((s) => s.id !== message.subentry_id), facades: made.plant.facades.filter((f) => f.id !== message.subentry_id) };
    }
    return message.arrangement ?? null;
  });
  const states = ['a', 'b', 'c', 'd', 'e', 'taken'].map((k) => meter(`sensor.${k}`, `Optimizer ${k}`));
  const page = (made.page = {
    words, thing, plantId: null, number: String, plant: structuredClone(made.plant), update: () => made.area.update(),
    go: (href, textContent, focus, className) => Object.assign(new FakeElement('a'), { href, textContent, className, dataset: { focus } }),
    address: (...parts) => `/${[parts[0], parts[2], parts[3]].filter(Boolean).join('/')}`,
    leaveFor: (path) => {
      made.left.push(path);
      page.thing = path.split('/surfaces/')[1];
      made.area.update();
    },
    card: { arrange: vi.fn() },
    hass: {
      callApi, callWS: made.ws, language: 'en', entities: { 'sensor.own': { platform: 'bright_side' } },
      states: Object.fromEntries([...states, meter('sensor.own', 'Expected power')].map((s) => [s.entity_id, s])),
      loadBackendTranslation: async () => texts,
    },
  });
  made.area = new SurfacesArea(page);
  made.area.update();
  made.roof = (id = 'south') => made.plant.surfaces.find((s) => s.id === id);
  return made;
}

const all = (root, is) => [root, ...(root.children ?? []).flatMap((c) => (c.children ? all(c, is) : []))].filter(is);
const row = (h, title) => all(h.area.root, (e) => e.className === 'row' && e.said.startsWith(title))[0];
const open = async (h, title) => {
  row(h, title).click();
  await settle();
  return FakeElement.asked;
};
const answer = async (said) => {
  FakeElement.asked.press(said);
  await settle();
};
/** Type into the form of the dialog, or of the page. */
const type = (root, values) => {
  const form = all(root, (e) => e.localName === 'bright-side-form' && Object.keys(values).every((name) => e.schema.some((f) => f.name === name)))[0];
  form.dispatchEvent(Object.assign(new Event('value-changed'), { detail: { value: { ...form.data, ...values } } }));
  return form;
};
const tick = (root, id) => {
  const box = all(root, (e) => e.dataset?.sensor === id)[0];
  box.checked = !box.checked;
  box.dispatchEvent(new Event('change'));
};
const pick = (root, index, value) => {
  const list = all(root, (e) => e.localName === 'select')[index];
  list.value = value;
  list.dispatchEvent(new Event('change'));
};

describe('the address of a roof', () => {
  it('stands behind that of the area, also for a second plant', () => {
    expect(placeOf('/setup/surfaces', true)).toEqual({ tab: 'setup', area: 'surfaces', plantId: null });
    expect(placeOf('/setup/surfaces/abc', true)).toEqual({ tab: 'setup', area: 'surfaces', plantId: 'abc' });
    expect(placeOf('/setup/surfaces/roof/south', true)).toEqual({ tab: 'setup', area: 'surfaces', thing: 'roof/south', plantId: null });
    expect(placeOf('/setup/surfaces/facade/new/abc', true)).toEqual({ tab: 'setup', area: 'surfaces', thing: 'facade/new', plantId: 'abc' });
    // Only there, and not for everybody.
    expect(placeOf('/setup/weather/roof/south', true).thing).toBeUndefined();
    expect(placeOf('/setup/surfaces/roof/south', false)).toMatchObject({ tab: 'today', area: null, thing: undefined });
  });

  it('leads to the list when it is gone', () => {
    const h = house({ thing: 'roof/gone' });
    expect(h.left).toEqual(['/setup/surfaces']);
    expect(h.area.title).toBeNull();
  });
});

describe('the list', () => {
  it('has a row for each and says how it is set', () => {
    const h = house();
    expect(row(h, 'South roof').href).toBe('/setup/surfaces/roof/south');
    expect(row(h, 'South roof').said).toContain('3 panels, direction 190°, tilt 35°');
    expect(row(h, 'West wall').href).toBe('/setup/surfaces/facade/wall');
    expect(all(h.area.root, (e) => e.localName === 'a' && e.said === 'Add a roof')[0].href).toBe('/setup/surfaces/roof/new');
  });

  it('says what it is for when it is empty', () => {
    const h = house({ surfaces: [], facades: [] });
    expect(h.area.root.said).toContain(words('roofsNone'));
    expect(h.area.root.said).toContain(words('wallsNone'));
  });
});

describe('a roof', () => {
  it('gets another name, and nothing else changes', async () => {
    const h = house({ thing: 'roof/south' });
    const dialog = await open(h, 'Name');
    type(dialog, { name: '  Main roof ' });
    await answer('Save');
    expect(h.sent).toEqual([{ name: 'Main roof', azimuth: 190, tilt: 35, peak_power: 1200, panel_entities: ['sensor.a', 'sensor.b', 'sensor.c'], efficiency: 90 }]);
    expect(h.area.title).toBe('Main roof');
    expect(h.area.root.said).toContain('Main roof');
    expect(h.area.root.said).toContain('Saved.');
    expect(h.open.size).toBe(0);
  });

  it('asks before another direction starts the learning again', async () => {
    const h = house({ thing: 'roof/south' });
    const dialog = await open(h, 'Direction');
    type(dialog, { azimuth: 200 });
    await answer('Save');
    expect(FakeElement.asked.said).toContain('Learn the shade of South roof anew?');
    await answer('Cancel');
    expect(h.sent).toEqual([]);
    dialog.press('Save');
    await settle();
    await answer('Save and start again');
    expect(h.roof().azimuth).toBe(200);
  });

  it('says an error of the dialog at its field, and keeps what was typed', async () => {
    const h = house({ thing: 'roof/south' });
    const dialog = await open(h, 'Panels');
    const form = type(dialog, { peak_power: 5 });
    await answer('Save');
    await answer('Save and start again');
    expect(form.error).toEqual({ peak_power: STRINGS.config_subentries.surface.error.peak_power_too_small });
    expect(form.data.peak_power).toBe(1200);
    expect(h.area.root.said).not.toContain('Saved.');
    expect([h.roof().peak_power, h.open.size]).toEqual([1200, 0]);

    type(dialog, { peak_power: 1200 });
    for (const id of ['a', 'b', 'c']) tick(dialog, `sensor.${id}`);
    dialog.press('Save');
    await settle();
    await answer('Take out');
    expect(dialog.said).toContain(STRINGS.config_subentries.surface.error.no_power);
  });

  it('does not overwrite what somebody else changed meanwhile', async () => {
    const h = house({ thing: 'roof/south' });
    const dialog = await open(h, 'Name');
    h.plant = { ...h.plant, surfaces: [{ ...h.roof(), name: 'Workshop' }] };
    const form = type(dialog, { name: 'Main roof' });
    await answer('Save');
    expect([h.sent, h.roof().name]).toEqual([[], 'Workshop']);
    expect(dialog.said).toContain(words('overtaken'));
    expect(form.data.name).toBe('Workshop');
    // Seen, and changed all the same.
    type(dialog, { name: 'Main roof' });
    await answer('Save');
    expect(h.roof().name).toBe('Main roof');
  });
});

describe('the panels of a roof', () => {
  it('offers the free power sensors, those of the roof first', async () => {
    const other = roof('garage', 'Garage', ['sensor.taken']);
    const h = house({ surfaces: [roof('south', 'South roof', ['sensor.c', 'sensor.a']), other], thing: 'roof/south' });
    const dialog = await open(h, 'Panels');
    expect(all(dialog, (e) => e.dataset?.sensor).map((e) => e.dataset.sensor)).toEqual(['sensor.c', 'sensor.a', 'sensor.b', 'sensor.d', 'sensor.e']);
    expect(dialog.said).toContain('Panel 1.1, 262\u00a0W now');
    expect(h.open.size).toBe(0);
  });

  it('asks whether a new sensor replaces a panel, and then loses nothing', async () => {
    const h = house({ thing: 'roof/south' });
    const dialog = await open(h, 'Panels');
    tick(dialog, 'sensor.b');
    tick(dialog, 'sensor.d');
    await answer('Save');
    const question = FakeElement.asked;
    expect(question.said).toContain(words('replacesAsk'));
    expect(question.said).toContain('New sensor of panel 1.2 (Optimizer b)');
    // Nothing is chosen for somebody who only presses the button.
    await answer('Continue');
    expect(question.said).toContain(words('replacesOpen'));
    expect(h.sent).toHaveLength(1);
    pick(question, 0, 'sensor.b');
    await answer('Continue');
    expect(h.sent[1]).toEqual({ 'sensor.d': 'sensor.b' });
    expect(h.sent[0].peak_power).toBe(1200);
    expect(h.roof().panels.map((p) => p.label)).toEqual(['1.1', '1.3', '1.2']);
    expect(h.area.root.said).toContain('Saved.');
  });

  it('says what is lost when the new sensor is a new panel, and stores nothing on a no', async () => {
    const h = house({ thing: 'roof/south' });
    const dialog = await open(h, 'Panels');
    tick(dialog, 'sensor.b');
    tick(dialog, 'sensor.d');
    await answer('Save');
    pick(FakeElement.asked, 0, 'new');
    await answer('Continue');
    expect(FakeElement.asked.said).toContain('Take out panel 1.2?');
    expect(FakeElement.asked.said).toContain(words('outText'));
    await answer('Cancel');
    expect([h.sent.length, h.open.size, h.roof().panels.length]).toEqual([1, 0, 3]);
    expect(h.area.root.said).not.toContain('Saved.');
  });

  it('asks again when two sensors are to replace the same panel', async () => {
    const h = house({ thing: 'roof/south' });
    const dialog = await open(h, 'Panels');
    for (const id of ['b', 'd', 'e']) tick(dialog, `sensor.${id}`);
    await answer('Save');
    pick(FakeElement.asked, 0, 'sensor.b');
    pick(FakeElement.asked, 1, 'sensor.b');
    await answer('Continue');
    expect(FakeElement.asked.said).toContain(STRINGS.config_subentries.surface.error.replaced_twice);
    expect(all(FakeElement.asked, (e) => e.localName === 'select').map((e) => e.value)).toEqual(['sensor.b', 'sensor.b']);
    pick(FakeElement.asked, 1, 'new');
    await answer('Continue');
    expect(h.sent.at(-1)).toEqual({ 'sensor.d': 'sensor.b', 'sensor.e': 'new' });
    // Four panels in place of three, each as strong as before.
    expect(h.roof().peak_power).toBe(1600);
  });

  it('stores nothing when somebody else changed the roof while it asked', async () => {
    const h = house({ thing: 'roof/south' });
    const dialog = await open(h, 'Panels');
    tick(dialog, 'sensor.b');
    tick(dialog, 'sensor.d');
    await answer('Save');
    h.plant = { ...h.plant, surfaces: [{ ...h.roof(), tilt: 40 }] };
    pick(FakeElement.asked, 0, 'sensor.b');
    await answer('Continue');
    expect(dialog.said).toContain(words('overtaken'));
    expect([h.roof().tilt, h.roof().panels[1].power, h.open.size]).toEqual([40, 'sensor.b', 0]);
  });

  it('lets the rated power follow, so that the others keep their shade', async () => {
    const h = house({ surfaces: [roof('south', 'South roof', ['sensor.a', 'sensor.b', 'sensor.c'], { peak_power: 1000 })], thing: 'roof/south' });
    const dialog = await open(h, 'Panels');
    const form = all(dialog, (e) => e.localName === 'bright-side-form')[0];
    tick(dialog, 'sensor.d');
    expect(form.data.peak_power).toBe(1333);
    await answer('Save');
    // No question: nothing is lost. What is sent are not the rounded watts.
    expect(h.sent[0].peak_power / 4).toBeCloseTo(1000 / 3, 7);
    expect(h.roof().panels).toHaveLength(4);
  });

  it('warns when another power per panel starts the shade again', async () => {
    const h = house({ thing: 'roof/south' });
    const dialog = await open(h, 'Panels');
    type(dialog, { peak_power: 1230 });
    tick(dialog, 'sensor.d');
    await answer('Save');
    expect(FakeElement.asked.said).toContain(words('anewPower'));
    await answer('Save and start again');
    expect(h.sent[0].peak_power).toBe(1230);
  });

  it('asks before a panel is taken out, and names it', async () => {
    const h = house({ thing: 'roof/south' });
    const dialog = await open(h, 'Panels');
    tick(dialog, 'sensor.c');
    await answer('Save');
    expect(FakeElement.asked.said).toContain('Take out panel 1.3?');
    expect(FakeElement.asked.said).not.toContain(words('outAnew'));
    await answer('Take out');
    expect([h.roof().panels.length, h.roof().peak_power]).toEqual([2, 800]);
  });

  it('warns before one large panel becomes several', async () => {
    const h = house({ surfaces: [roof('south', 'South roof', [], { power: 'sensor.e' })], thing: 'roof/south' });
    const dialog = await open(h, 'Panels');
    tick(dialog, 'sensor.a');
    tick(dialog, 'sensor.b');
    await answer('Save');
    expect(FakeElement.asked.said).toContain(words('splitText'));
    await answer('Save and start again');
    expect(h.sent[0]).toMatchObject({ panel_entities: ['sensor.a', 'sensor.b'], power_entity: 'sensor.e', peak_power: 1200 });
  });
});

describe('counting from right to left', () => {
  const knob = (h) => all(h.area.root, (e) => e.attributes?.role === 'switch')[0];

  it('is stored in the arrangement as it is now', async () => {
    const h = house({ thing: 'roof/south' });
    // Arranged in another window since.
    h.plant = { ...h.plant, arrangement: { rotate: 90 } };
    knob(h).click();
    await settle();
    expect(h.plant.arrangement).toEqual({ rotate: 90, surfaces: { south: { mirror: true } } });
    expect(h.page.card.arrange).toHaveBeenCalledWith(h.plant.arrangement);
    knob(h).click();
    await settle();
    expect(h.plant.arrangement).toEqual({ rotate: 90 });
  });

  it('says when somebody else turned it meanwhile', async () => {
    const h = house({ thing: 'roof/south' });
    h.plant = { ...h.plant, arrangement: { surfaces: { south: { mirror: true } } } };
    knob(h).click();
    await settle();
    expect(h.area.root.said).toContain(words('overtaken'));
    expect(h.ws).not.toHaveBeenCalledWith(expect.objectContaining({ type: 'bright_side/arrangement/set' }));
  });

  it('leads to the arrangement while that is not saved', () => {
    vi.stubGlobal('document', { ...document, createElement: (name) => Object.assign(new FakeElement(name), { setConfig: vi.fn() }) });
    const h = house({ thing: 'roof/south' });
    const arrange = new Arrange({ ...h.page, insight: { plant: h.page.plant } });
    arrange.editor.dispatchEvent(Object.assign(new Event('config-changed'), { detail: { config: { rotate: 90 } } }));
    h.area.update();
    expect(knob(h)).toBeUndefined();
    expect(row(h, 'Count').href).toBe('/setup/arrange');
    arrange.drop();
  });
});

describe('taking out', () => {
  it('asks, says what is lost, and leads back to the list', async () => {
    const h = house({ thing: 'roof/south' });
    h.area.root.press('Take out this roof');
    await settle();
    expect(FakeElement.asked.said).toContain('Take out South roof?');
    expect(FakeElement.asked.said).toContain(words('removeRoofThen', { count: 3 }));
    await answer('Keep it');
    expect(h.plant.surfaces).toHaveLength(1);
    h.area.root.press('Take out this roof');
    await answer('Take out this roof');
    expect(h.plant.surfaces).toEqual([]);
    expect(h.left).toEqual(['/setup/surfaces']);
    expect(h.area.root.said).toContain('South roof is taken out.');
  });

  it('does not happen with more in it than the question said', async () => {
    const h = house({ thing: 'roof/south' });
    h.area.root.press('Take out this roof');
    h.plant = { ...h.plant, surfaces: [roof('south', 'South roof', ['sensor.a', 'sensor.b', 'sensor.c', 'sensor.d'])] };
    await answer('Take out this roof');
    expect(h.plant.surfaces).toHaveLength(1);
    expect(h.area.root.said).toContain(words('overtakenOut'));
  });

  it('works for a facade too', async () => {
    const h = house({ thing: 'facade/wall' });
    expect(h.area.root.said).toBe('Name West wall Direction and tilt direction 280°, tilt 90° Take out this facade');
    h.area.root.press('Take out this facade');
    expect(FakeElement.asked.said).toContain(words('removeWallThen'));
    await answer('Take out this facade');
    expect(h.plant.facades).toEqual([]);
  });
});

describe('something new', () => {
  it('is a roof with its sensors, and then it is open', async () => {
    const h = house({ thing: 'roof/new' });
    const { root } = h.area;
    type(root, { name: 'Garage', azimuth: 90, tilt: 10 });
    type(root, { peak_power: 800 });
    root.press('Save');
    await settle();
    expect(root.said).toContain(STRINGS.config_subentries.surface.error.no_power);
    expect([h.plant.surfaces.length, h.open.size]).toEqual([1, 0]);
    tick(root, 'sensor.d');
    tick(root, 'sensor.e');
    root.press('Save');
    await settle();
    expect(h.sent.at(-1)).toEqual({ name: 'Garage', azimuth: 90, tilt: 10, peak_power: 800, panel_entities: ['sensor.d', 'sensor.e'], efficiency: 90 });
    const { id } = h.plant.surfaces.at(-1);
    expect(h.left).toEqual([`/setup/surfaces/roof/${id}`]);
    expect(h.area.root.said).toContain('Added.');
  });

  it('is a facade named after its direction, unless somebody names it', async () => {
    const h = house({ thing: 'facade/new' });
    const form = type(h.area.root, { azimuth: 95 });
    expect(form.data).toEqual({ name: 'East facade', azimuth: 95, tilt: 90 });
    type(h.area.root, { azimuth: 185 });
    expect(form.data.name).toBe('South facade');
    type(h.area.root, { name: 'Door' });
    form.data = { ...form.data, name: 'Door' };
    type(h.area.root, { azimuth: 270 });
    h.area.root.press('Save');
    await settle();
    expect(h.sent).toEqual([{ name: 'Door', azimuth: 270, tilt: 90 }]);
  });

  it('can be the first roof of a plant, before there is a house to show', () => {
    const page = new BrightSidePage();
    const update = vi.fn();
    Object.assign(page, {
      _hass: { user: { is_admin: true }, config: {} }, words, tab: 'setup', area: 'surfaces', notice: new FakeElement('div'), classList: new FakeElement('x').classList,
      main: new FakeElement('main'), place: new FakeElement('div'), before: new FakeElement('div'), content: new FakeElement('div'), wait: new FakeElement('div'),
      card: { insight: null, trouble: 'noSurface', stale: null, readPlant: () => ({ entry_id: 'plant', surfaces: [], facades: [] }) },
    });
    page.tabs.set('setup', { root: new FakeElement('div'), update });
    page.update();
    expect(update).toHaveBeenCalledTimes(1);
    page.area = null;
    page.update();
    expect(update).toHaveBeenCalledTimes(1);
    // Step by step first, and the form of a roof beside it.
    expect(all(page.wait, (e) => e.localName === 'a').map((a) => a.href)).toEqual(['/bright-side/setup/start', '/bright-side/setup/surfaces/roof/new']);
  });
});
