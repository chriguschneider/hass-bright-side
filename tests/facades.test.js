// Adding, changing and removing a facade: what is sent to Home Assistant, and
// what is made of its answers.
import { describe, expect, it, vi } from 'vitest';
import { BrightSideCardEditor } from '../custom_components/bright_side/frontend/bright-side-card-editor.js';
import { nameFor, plantWhen, removeFacade, saveFacade } from '../custom_components/bright_side/frontend/facades.js';
import { saveOptions } from '../custom_components/bright_side/frontend/flow.js';
import { textFor } from '../custom_components/bright_side/frontend/text.js';
import { GABLE } from './card_plants.js';

const FLOW = 'config/config_entries/subentries/flow';
const WALL = { name: 'North facade', azimuth: 20, tilt: 90 };
const form = (fields = []) => ({ type: 'form', flow_id: 'f1', data_schema: fields });

/** Home Assistant that gives these answers in turn; an Error is thrown. */
function answering(...answers) {
  const callApi = vi.fn(async () => {
    const next = answers.shift();
    if (next?.status_code || next instanceof Error) throw next;
    return next;
  });
  return { callApi };
}

describe('a facade', () => {
  it('is added through the flow of the integration', async () => {
    const hass = answering(form([{ name: 'tilt', default: 45 }]), { type: 'create_entry' });
    await saveFacade(hass, 'E', WALL);
    expect(hass.callApi.mock.calls).toEqual([
      ['POST', FLOW, { handler: ['E', 'facade'] }],
      ['POST', `${FLOW}/f1`, WALL],
    ]);
  });

  it('is changed there too, and keeps what was not asked', async () => {
    const hass = answering(
      form([{ name: 'name', description: { suggested_value: 'Old' } }, { name: 'later', description: { suggested_value: 7 } }]),
      { type: 'abort', reason: 'reconfigure_successful' },
    );
    await saveFacade(hass, 'E', WALL, 'F1');
    expect(hass.callApi.mock.calls[0][2]).toEqual({ handler: ['E', 'facade'], subentry_id: 'F1' });
    expect(hass.callApi.mock.calls[1][2]).toEqual({ ...WALL, later: 7 });
  });

  it('is refused with a reason, and leaves no open flow', async () => {
    const hass = answering(form(), { error: 'Response error: 400', status_code: 400, body: { errors: { azimuth: 'Value 999 is too large' } } }, {});
    await expect(saveFacade(hass, 'E', WALL)).rejects.toThrow('azimuth: Value 999 is too large');
    expect(hass.callApi).toHaveBeenLastCalledWith('DELETE', `${FLOW}/f1`);

    const asksAgain = answering(form(), { type: 'form', errors: { base: 'no' } }, {});
    await expect(saveFacade(asksAgain, 'E', WALL)).rejects.toThrow('base: no');
    await expect(saveFacade(answering({ type: 'abort', reason: 'gone' }), 'E', WALL)).rejects.toThrow('gone');
  });

  it('cannot be added by somebody who is no administrator', async () => {
    const hass = answering({ error: 'Response error: 401', status_code: 401, body: '401: Unauthorized' });
    await expect(saveFacade(hass, 'E', WALL)).rejects.toThrow('Response error: 401');
    expect(hass.callApi).toHaveBeenCalledTimes(1);

    const editor = new BrightSideCardEditor();
    for (const is_admin of [true, false]) {
      editor._hass = { user: { is_admin } };
      expect(editor._mayAdd).toBe(is_admin);
    }
  });

  it('is removed by the command of Home Assistant', async () => {
    const callWS = vi.fn(async () => null);
    await removeFacade({ callWS }, 'E', 'F1');
    expect(callWS).toHaveBeenCalledWith({ type: 'config_entries/subentries/delete', entry_id: 'E', subentry_id: 'F1' });
    await expect(removeFacade({ callWS: async () => { throw { code: 'not_found', message: 'Gone' }; } }, 'E', 'F1')).rejects.toThrow('Gone');
  });
});

describe('the options of a plant', () => {
  const OPTIONS = 'config/config_entries/options/flow';

  it('keep what was not asked, also in the second step', async () => {
    const hass = answering(
      { ...form([{ name: 'show_in_sidebar', default: true }, { name: 'forecast_source', default: 'meteoswiss' }]), step_id: 'init' },
      { ...form([{ name: 'weather_entity', default: 'weather.home' }]), step_id: 'meteoswiss', errors: {} },
      { type: 'create_entry' },
    );
    await saveOptions(hass, 'E', { show_in_sidebar: false });
    expect(hass.callApi.mock.calls).toEqual([
      ['POST', OPTIONS, { handler: 'E' }],
      ['POST', `${OPTIONS}/f1`, { show_in_sidebar: false, forecast_source: 'meteoswiss' }],
      ['POST', `${OPTIONS}/f1`, { weather_entity: 'weather.home' }],
    ]);
  });

  it('say which field was wrong, and leave no open flow', async () => {
    const hass = answering({ ...form(), step_id: 'init' }, { ...form(), step_id: 'init', errors: { base: 'incomplete' } }, {});
    await expect(saveOptions(hass, 'E', {})).rejects.toMatchObject({ message: 'base: incomplete', fields: { base: 'incomplete' } });
    expect(hass.callApi).toHaveBeenLastCalledWith('DELETE', `${OPTIONS}/f1`);
  });
});

describe('the plant after a change', () => {
  const quick = { patience: 200, pause: 1 };

  it('is waited for while the integration starts again', async () => {
    const answers = [null, { facades: [] }, null, { facades: [WALL] }];
    const callWS = vi.fn(async () => {
      const next = answers.shift();
      if (!next) throw { code: 'not_found' };
      return next;
    });
    expect(await plantWhen({ callWS }, 'E', (p) => p.facades.length, quick)).toEqual({ facades: [WALL] });
    expect(callWS).toHaveBeenCalledTimes(4);
  });

  it('is given up on after a while', async () => {
    expect(await plantWhen({ callWS: async () => ({ facades: [] }) }, 'E', (p) => p.facades.length, { patience: 20, pause: 1 })).toBeNull();
  });
});

describe('the name of a new facade', () => {
  it('follows the direction, in the language of the person', () => {
    const named = (language) => [0, 20, 45, 110, 180, 225, 290, 340].map((a) => nameFor(a, [], textFor(language)));
    expect(named('en')).toEqual(['North facade', 'North facade', 'Northeast facade', 'East facade', 'South facade', 'Southwest facade', 'West facade', 'North facade']);
    expect(named('de')[4]).toBe('Südfassade');
  });

  it('is not one that is taken', () => {
    const taken = (...names) => names.map((name) => ({ name }));
    expect(nameFor(180, GABLE.facades, textFor('en'))).toBe('South facade');
    expect(nameFor(180, taken('South facade', 'South facade 2'), textFor('en'))).toBe('South facade 3');
  });
});
