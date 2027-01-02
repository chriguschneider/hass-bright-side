// The areas of the setup that choose the weather source and the station, and
// the state of the inputs above them: what is asked, what is sent through the
// options dialog of Home Assistant, and what is said when it is not taken.
import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readOptions, saveOptions, throughFlow } from '../custom_components/bright_side/frontend/flow.js';
import { ForecastTab } from '../custom_components/bright_side/frontend/page-forecast.js';
import { InputState, StationArea, WeatherArea } from '../custom_components/bright_side/frontend/page-inputs.js';
import { PAGE_LANGUAGES, pageTextFor } from '../custom_components/bright_side/frontend/page-text.js';
import { fakeDom, FakeElement } from './fake_dom.js';

const FLOW = 'config/config_entries/options/flow';
const STRINGS = JSON.parse(readFileSync(new URL('../custom_components/bright_side/strings.json', import.meta.url), 'utf8'));
const TEXTS = STRINGS.options.error;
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

const sensor = (id, friendly_name, device_class, unit, state = '412') =>
  ({ entity_id: id, state, attributes: { friendly_name, device_class, unit_of_measurement: unit } });
const STATES = [
  sensor('sensor.hill_radiation', 'Hill radiation', 'irradiance', 'W/m²'),
  sensor('sensor.terrace_light', 'Terrace light', 'illuminance', 'lx', '8000'),
  sensor('sensor.bright_side_global', 'Global horizontal irradiance', 'irradiance', 'W/m²'),
  sensor('sensor.outside', 'Outside', 'temperature', '°C', '18'),
];
const weather = (name) => ({ entity_id: `weather.${name}`, state: 'sunny', attributes: { friendly_name: name } });

/** A Home Assistant that stores `options` through the dialog of the integration, as config_flow.py does. */
function house({ options = {}, places = [], before = () => {} } = {}) {
  const made = { options: { forecast_source: 'none', station_cadence: 'several', update_interval: 5, ...options }, open: new Map(), sent: [] };
  const form = (flow_id, step_id, names, errors) => ({
    type: 'form', flow_id, step_id, errors,
    data_schema: names.map((name) => ({ name, ...(made.options[name] === undefined ? {} : { description: { suggested_value: made.options[name] } }) })),
  });
  const first = (id, errors) => form(id, 'init', ['station_entity', 'station_cadence', 'update_interval', 'forecast_source'], errors);
  let count = 0;
  const callApi = vi.fn(async (method, url, data) => {
    if (method === 'DELETE') return void made.open.delete(url.split('/').at(-1));
    if (url === FLOW) {
      made.open.set(`f${++count}`, null);
      return first(`f${count}`);
    }
    const id = url.split('/').at(-1);
    const values = JSON.parse(JSON.stringify(data));
    const held = made.open.get(id);
    made.sent.push(values);
    if (!held) {
      if (values.station_entity === 'sensor.terrace_light') return first(id, { station_entity: 'station_unit' });
      if (values.forecast_source === 'meteoswiss') {
        made.open.set(id, values);
        return form(id, 'meteoswiss', ['weather_entity']);
      }
    }
    made.open.delete(id);
    made.options = { ...held, ...values };
    return { type: 'create_entry' };
  });
  const states = Object.fromEntries([...STATES, ...places.map(weather)].map((s) => [s.entity_id, s]));
  const page = (made.page = {
    words, round: 1, number: String, insight: { plant: { entry_id: 'plant' } }, plant: { entry_id: 'plant' },
    hass: {
      callApi, states,
      entities: { 'sensor.bright_side_global': { platform: 'bright_side' }, ...Object.fromEntries(places.map((p) => [`weather.${p}`, { platform: 'meteoswiss_weather' }])) },
      loadBackendTranslation: vi.fn(async () => (key) => TEXTS[key.replace('component.bright_side.options.error.', '')] ?? ''),
    },
  });
  made.show = async (Area) => {
    made.area = new Area(page);
    made.area.update();
    await settle();
    before(made);
    made.sent.length = 0;
    return made.area;
  };
  return made;
}
const answer = async (said) => {
  FakeElement.asked.press(said);
  await settle();
};
const select = async (row, value) => {
  row.list.value = value;
  row.list.dispatchEvent(new Event('change'));
  await settle();
};
const offered = (row) => row.list.children.flatMap((o) => (o.localName === 'optgroup' ? o.children : [o])).map((o) => o.value);
const press = async (area, value) => {
  area.choice.items.find((i) => i.dataset.value === value).click();
  await settle();
};
const chosen = ({ items }) => items.filter((i) => i.attributes['aria-checked'] === 'true').map((i) => i.dataset.value);

describe('the dialog behind the page', () => {
  it('is read and closed again, and stores nothing', async () => {
    const h = house({ options: { forecast_source: 'meteoswiss', weather_entity: 'weather.hill', station_entity: 'sensor.hill_radiation' } });
    const stored = h.options;
    expect(await readOptions(h.page.hass, 'plant', words)).toEqual({
      forecast_source: 'meteoswiss', weather_entity: 'weather.hill', station_entity: 'sensor.hill_radiation', station_cadence: 'several', update_interval: 5,
    });
    expect(h.options).toBe(stored);
    expect(h.open.size).toBe(0);
  });

  it('is not sent further than it was opened without MeteoSwiss', async () => {
    const h = house({ options: { forecast_source: 'open_meteo' } });
    await readOptions(h.page.hass, 'plant', words);
    expect(h.sent).toEqual([]);
    expect(h.open.size).toBe(0);
  });

  it('gives every form its own values', async () => {
    const h = house();
    await saveOptions(h.page.hass, 'plant', { forecast_source: 'meteoswiss' }, words, { later: () => ({ weather_entity: 'weather.hill' }) });
    expect(h.sent).toEqual([{ forecast_source: 'meteoswiss', station_cadence: 'several', update_interval: 5 }, { weather_entity: 'weather.hill' }]);
    expect(h.options).toMatchObject({ forecast_source: 'meteoswiss', weather_entity: 'weather.hill', update_interval: 5 });
  });

  it('stores two changes made at once one after the other', async () => {
    const h = house();
    await Promise.all([
      saveOptions(h.page.hass, 'plant', { station_cadence: 'hourly' }, words), saveOptions(h.page.hass, 'plant', { update_interval: 9 }, words),
    ]);
    expect(h.options).toMatchObject({ station_cadence: 'hourly', update_interval: 9 });
  });

  it('stores nothing when the second form is refused, and is closed', async () => {
    const h = house();
    const { callApi } = h.page.hass;
    const real = callApi.getMockImplementation();
    callApi.mockImplementation(async (method, url, data) => {
      if (data?.weather_entity) throw { status_code: 400, body: { errors: { weather_entity: 'not a weather entity' } } };
      return real(method, url, data);
    });
    const before = h.options;
    await expect(saveOptions(h.page.hass, 'plant', { forecast_source: 'meteoswiss' }, words, { later: () => ({ weather_entity: 'x' }) }))
      .rejects.toMatchObject({ fields: { weather_entity: 'not a weather entity' } });
    expect(h.options).toBe(before);
    expect(h.open.size).toBe(0);
  });

  it('does not take the place of what somebody else set meanwhile', async () => {
    const h = house({ options: { forecast_source: 'open_meteo' } });
    await expect(saveOptions(h.page.hass, 'plant', { forecast_source: 'none' }, words, { was: { forecast_source: 'meteoswiss' } }))
      .rejects.toMatchObject({ overtaken: true, message: words('overtaken') });
    expect(h.sent).toEqual([]);
    expect(h.open.size).toBe(0);
  });

  it('speaks with the words of its own kind', async () => {
    const localize = vi.fn(() => 'In watts, please.');
    const answers = [{ type: 'form', flow_id: 'f', step_id: 'user' }, { type: 'form', flow_id: 'f', step_id: 'user', errors: { peak_power: 'peak_power_too_small' }, description_placeholders: { detail: 'x' } }];
    const hass = { callApi: async () => answers.shift(), loadBackendTranslation: async () => localize };
    await expect(throughFlow(hass, 'config/config_entries/subentries/flow', { handler: ['plant', 'surface'] }, {}, words))
      .rejects.toMatchObject({ message: 'In watts, please.', fields: { peak_power: 'In watts, please.' } });
    expect(localize).toHaveBeenCalledWith('component.bright_side.config_subentries.surface.error.peak_power_too_small', { detail: 'x' });
  });
});

describe('the weather source', () => {
  it('is suggested with the reason, and never chosen by itself', async () => {
    for (const [places, title, why] of [[[], 'Suggestion: Open-Meteo', 'suggestOpen'], [['hill'], 'Suggestion: MeteoSwiss', 'suggestSwiss']]) {
      const h = house({ places });
      const area = await h.show(WeatherArea);
      expect(area.hint.said).toBe(`${title} ${words(why)}`);
      expect(chosen(area.choice)).toEqual(['none']);
      expect(area.choice.items.map((i) => i.dataset.value)).toEqual([...(places.length ? ['meteoswiss'] : []), 'open_meteo', 'none']);
      expect(h.sent).toEqual([]);
    }
  });

  it('sends nothing before the question about the location is answered with yes', async () => {
    const h = house();
    const area = await h.show(WeatherArea);
    await press(area, 'open_meteo');
    expect(FakeElement.asked.said).toContain(words('openMeteoAskText'));
    await answer(words('historyNo'));
    expect(h.sent).toEqual([]);
    expect(chosen(area.choice)).toEqual(['none']);

    await press(area, 'open_meteo');
    await answer(words('openMeteoYes'));
    expect(h.options.forecast_source).toBe('open_meteo');
    expect(chosen(area.choice)).toEqual(['open_meteo']);
    expect(area.note.said).toBe('Saved.');
    expect(area.hint.children).toEqual([]);
  });

  it('names the host, the rounding and how often in the question, in every language', () => {
    for (const texts of Object.values(PAGE_LANGUAGES)) {
      for (const part of ['api.open-meteo.com', /kilomet/i, /hour|Stunde/]) expect(texts.openMeteoAskText).toMatch(part);
    }
  });

  it('takes the only entity of MeteoSwiss along', async () => {
    const h = house({ places: ['hill'] });
    await press(await h.show(WeatherArea), 'meteoswiss');
    expect(h.options).toMatchObject({ forecast_source: 'meteoswiss', weather_entity: 'weather.hill' });
    expect(h.area.entity.root.hidden).toBe(false);
  });

  it('asks which one where there are several, and stores both at once', async () => {
    const h = house({ options: { forecast_source: 'open_meteo' }, places: ['hill', 'valley'] });
    const area = await h.show(WeatherArea);
    await press(area, 'meteoswiss');
    expect(h.sent).toEqual([]);
    expect(area.note.said).toContain('Not saved yet');
    expect(FakeElement.focused).toBe(area.entity.list);
    expect(offered(area.entity)).toEqual(['', 'weather.hill', 'weather.valley']);
    await select(area.entity, 'weather.valley');
    expect(h.options).toMatchObject({ forecast_source: 'meteoswiss', weather_entity: 'weather.valley' });
    expect(area.note.children).toEqual([]);
    expect(offered(area.entity)).toEqual(['weather.hill', 'weather.valley']);
    await select(area.entity, 'weather.hill');
    expect(h.options.weather_entity).toBe('weather.hill');
  });

  it('forgets a source without its entity when somebody leaves', async () => {
    const h = house({ places: ['hill', 'valley'] });
    const area = await h.show(WeatherArea);
    await press(area, 'meteoswiss');
    area.leave();
    area.update();
    await settle();
    expect(chosen(area.choice)).toEqual(['none']);
    expect(h.options.forecast_source).toBe('none');
  });

  it('shows what somebody else chose meanwhile, instead of replacing it', async () => {
    const h = house({ places: ['hill'], before: (made) => (made.options = { ...made.options, forecast_source: 'open_meteo' }) });
    const area = await h.show(WeatherArea);
    await press(area, 'meteoswiss');
    expect(h.options.forecast_source).toBe('open_meteo');
    expect(chosen(area.choice)).toEqual(['open_meteo']);
    expect(area.note.said).toBe(words('overtaken'));
  });

  it('only moves with the arrow keys', async () => {
    const h = house({ places: ['hill'] });
    const area = await h.show(WeatherArea);
    const [swiss, , none] = area.choice.items;
    const key = Object.assign(new Event('keydown', { cancelable: true }), { key: 'ArrowRight' });
    Object.defineProperty(key, 'target', { value: none });
    area.choice.root.dispatchEvent(key);
    await settle();
    expect(FakeElement.focused).toBe(swiss);
    expect(h.sent).toEqual([]);
  });
});

it('sends an administrator from the forecast without a source to where one is chosen', () => {
  const page = {
    words, admin: true, plantId: 'b', info: { forecast: null }, plants: 'setup', round: 1,
    hass: { states: {}, config: { time_zone: 'UTC' }, locale: { language: 'en' }, callWS: () => new Promise(() => {}) },
    insight: { plant: { forecast: {} }, cells: [], values: { kwh: new Map() } },
    address(...parts) { return [this.plants, ...parts].join('/'); },
    go: (href, textContent) => Object.assign(new FakeElement('a'), { href, textContent }),
  };
  const tab = new ForecastTab(page);
  tab.day = vi.fn();
  tab.update();
  expect(tab.noSource.find(words('chooseSource')).map((a) => a.href)).toEqual(['setup/setup/b/weather']);
});

describe('the check against a station', () => {
  it('lists what measures sunlight, without the values of Bright Side itself', async () => {
    const h = house();
    const area = await h.show(StationArea);
    expect(offered(area.sensor)).toEqual(['', 'sensor.hill_radiation', 'sensor.terrace_light']);
    expect(area.sensor.list.children.at(-1).label).toBe(words('stationLight'));
    expect([area.rhythm.hidden, area.needs.hidden]).toEqual([true, false]);
  });

  it('stores a sensor at once, and says what it measures', async () => {
    const h = house();
    const area = await h.show(StationArea);
    await select(area.sensor, 'sensor.hill_radiation');
    expect(h.options).toMatchObject({ station_entity: 'sensor.hill_radiation', update_interval: 5 });
    expect(area.sensor.root.said).toContain('412\u00a0W/m² now');
    expect(area.sensor.root.said).toContain('Saved.');
    expect([area.rhythm.hidden, area.needs.hidden]).toEqual([false, true]);
    area.cadence.items[1].click();
    await settle();
    expect(h.options.station_cadence).toBe('hourly');
    expect(chosen(area.cadence)).toEqual(['hourly']);
  });

  it('has the page watch the sensor, whose value it shows', async () => {
    const h = house({ options: { station_entity: 'sensor.hill_radiation' } });
    const area = await h.show(StationArea);
    expect(area.watches).toEqual(['sensor.hill_radiation']);
    h.page.hass.states['sensor.hill_radiation'] = { ...STATES[0], state: '99' };
    area.update();
    expect(area.sensor.root.said).toContain('99\u00a0W/m² now');
  });

  it('refuses a light sensor with the reason at the field, and keeps what was set', async () => {
    const h = house({ options: { station_entity: 'sensor.hill_radiation' } });
    const area = await h.show(StationArea);
    await select(area.sensor, 'sensor.terrace_light');
    expect(h.options.station_entity).toBe('sensor.hill_radiation');
    expect(area.sensor.list.value).toBe('sensor.hill_radiation');
    expect(area.sensor.list.attributes['aria-invalid']).toBe('true');
    expect(area.sensor.root.said).toContain(`Terrace light: ${TEXTS.station_unit}`);
    expect(h.open.size).toBe(0);
  });

  it('asks before it is taken out', async () => {
    const h = house({ options: { station_entity: 'sensor.hill_radiation' } });
    const area = await h.show(StationArea);
    await select(area.sensor, '');
    await answer(words('stationLeaveNo'));
    expect(area.sensor.list.value).toBe('sensor.hill_radiation');
    expect(h.sent).toEqual([]);
    await select(area.sensor, '');
    await answer(words('stationLeaveYes'));
    expect(h.options).not.toHaveProperty('station_entity');
    expect(h.options.station_cadence).toBe('several');
  });

  it('still shows a sensor that is gone', async () => {
    const h = house({ options: { station_entity: 'sensor.gone' } });
    const area = await h.show(StationArea);
    expect(area.sensor.list.value).toBe('sensor.gone');
    expect(offered(area.sensor)).toContain('sensor.gone');
    expect(area.sensor.root.said).toContain(words('stationSilent'));
  });

  it('shows what somebody else chose meanwhile, instead of replacing it', async () => {
    const h = house({ before: (made) => (made.options = { ...made.options, station_entity: 'sensor.other' }) });
    const area = await h.show(StationArea);
    await select(area.sensor, 'sensor.hill_radiation');
    expect(h.options.station_entity).toBe('sensor.other');
    expect(area.sensor.list.value).toBe('sensor.other');
    expect(area.sensor.root.said).toContain(words('overtaken'));
  });

  it('follows a change made elsewhere once the page was read anew', async () => {
    const h = house();
    const area = await h.show(StationArea);
    h.options = { ...h.options, station_entity: 'sensor.hill_radiation' };
    h.page.round++;
    area.update();
    await settle();
    expect(area.sensor.list.value).toBe('sensor.hill_radiation');
  });

  it('says when the options cannot be read, and tries again', async () => {
    const h = house();
    const { callApi } = h.page.hass;
    callApi.mockImplementationOnce(async () => { throw { error: 'Request error' }; });
    const area = await h.show(StationArea);
    expect(area.unread.said).toContain(words('optionsUnread'));
    expect(area.body.hidden).toBe(true);
    area.unread.press(words('again'));
    await settle();
    expect(area.body.hidden).toBe(false);
  });
});

describe('the state of the inputs', () => {
  const said = (info, review = {}, more = {}) => {
    const state = new InputState({
      words, info, review: { reports: 3, mute: false, ...review }, refresh: vi.fn(), ...more,
      insight: { cells: [1, 2, 3], values: { up: true } },
    });
    state.update();
    return state.root.said;
  };

  it('tells for each whether it delivers', () => {
    expect(said({ forecast: { source: 'open_meteo', age: 12 }, station: { reports: true } }))
      .toBe('Data Panels all 3 report Weather forecast Open-Meteo, 12\u00a0min old Station reports');
    expect(said({ forecast: { source: 'meteoswiss', age: 240 }, station: { reports: false } }, { reports: 2 }))
      .toBe('Data Panels 2 of 3 report Weather forecast MeteoSwiss, 4\u00a0h old Station no value right now');
  });

  it('says what could not be checked, and why', () => {
    expect(said(undefined, {}, { failed: 'gone' })).toContain(`${words('noInputs')} gone`);
  });
});
