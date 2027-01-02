// What the calculation gets from outside, in the setup: whether it arrives, and
// the two areas in which it is chosen, the weather source and the station.
//
// What is chosen is read from the options dialog of Home Assistant and stored
// through it (flow.js), for administrators only.

import { within } from './day.js';
import { readOptions, saveOptions } from './flow.js';
import { mark } from './icons.js';
import { ask } from './look.js';
import { box, choice, failure, keep, lines, outcome, pick, rows, shapes } from './page-parts.js';
import { html } from './picture.js';

export const SOURCES = { open_meteo: 'Open-Meteo', meteoswiss: 'MeteoSwiss' };
// The integration that MeteoSwiss is read through (ADR-0007), and this one.
const METEOSWISS = 'meteoswiss_weather';
export const OWN = 'bright_side';
const IRRADIANCE = 'W/m²';
// Minutes after which a forecast that is read every hour is late.
const LATE = 180;

/** Whether the panels, the forecast and the station deliver. */
export class InputState {
  constructor(page) {
    this.page = page;
    this.root = html('div');
  }

  update() {
    const { words, info, failed, insight, review: { reports, mute } } = this.page;
    const { cells: { length: count }, values: { up } } = insight;
    const panels =
      reports === count ? ['ok', words('allReport', { count })]
      : reports ? ['notice', words('someReport', { good: reports, count })]
      : !up ? ['unknown', words('nightSilent')]
      // At dawn nobody has a value yet, and nothing is wrong.
      : [mute ? 'problem' : 'unknown', words('noneReport')];
    const source = SOURCES[info?.forecast?.source];
    const age = info?.forecast?.age ?? null;
    const forecast =
      !info?.forecast ? [null, words('notChosen')]
      : age === null ? ['notice', words('noForecastNow', { source })]
      : age < LATE ? ['ok', words('minutesOld', { source, value: age })]
      : ['notice', words('hoursOld', { source, value: Math.round(age / 60) })];
    const station =
      !info?.station ? [null, words('notChosen')]
      : info.station.reports ? ['ok', words('stationReports')]
      : ['notice', words('stationSilent')];
    const inputs = [['dataPanels', panels], ...(info ? [['dataForecast', forecast], ['dataStation', station]] : [])];
    keep(this.root, [inputs, failed], () => [box(words('data'),
      rows(inputs.map(([name, [state, text]]) => [
        words(name), html('span', { className: 'state' }, state && mark(state), text),
      ])),
      failed ? failure(words, { what: words('noInputs'), why: failed, retry: () => this.page.refresh() }) : null,
    )]);
  }
}

/** Entities as options of a list, by name; two of the same name are told apart by their ID. */
export function named(states) {
  const names = states.map((s) => [s.entity_id, s.attributes.friendly_name ?? s.entity_id]);
  const taken = (name) => names.filter(([, n]) => n === name).length > 1;
  return names.map(([id, name]) => [id, taken(name) ? `${name} (${id})` : name]).sort(([, a], [, b]) => a.localeCompare(b, undefined, { numeric: true }));
}

/** An area that shows and changes options of the plant. */
class OptionsArea {
  // The options as this window knows them; null until they are read.
  given = null;
  failed = null;
  working = false;
  round = null;
  turn = 0;

  constructor(page) {
    this.page = page;
    this.unread = html('div');
    this.body = html('div', { hidden: true });
    this.root = html('section', { className: 'box inputs' }, this.unread, this.body);
  }

  /** The area is open; the options are read again whenever the page has read the plant again. */
  update() {
    if (this.round !== this.page.round) {
      this.round = this.page.round;
      this.read();
    }
    this.show();
  }

  /** Somebody goes elsewhere: the next visit reads again. */
  leave() {
    this.round = null;
    this.turn++;
  }

  async read() {
    const turn = ++this.turn;
    const { hass, insight, words } = this.page;
    let given = null;
    let failed = null;
    try {
      given = await within(readOptions(hass, insight.plant.entry_id, words));
    } catch (error) {
      failed = error.message;
    }
    // Something was stored meanwhile, and the answer may be from before.
    if (turn !== this.turn) return;
    this.given = given ?? this.given;
    this.failed = failed;
    this.show();
  }

  /** Store `values`, and `second` in the form that follows, unless somebody else changed them since they were read. */
  async save(values, second = {}) {
    const { hass, insight, words } = this.page;
    const all = { ...values, ...second };
    const was = Object.fromEntries(Object.keys(all).map((name) => [name, this.given[name]]));
    this.turn++;
    this.working = true;
    try {
      await saveOptions(hass, insight.plant.entry_id, values, words, { was, later: () => second });
      this.given = { ...this.given, ...all };
    } catch (error) {
      if (error.overtaken) await this.read();
      throw error;
    } finally {
      this.turn++;
      this.working = false;
    }
  }

  /** What to say when it was not stored: the words of the server, or ours and its reason. */
  reason(error, field) {
    return error.overtaken ? error.message : error.fields?.[field] ?? this.page.words('notSaved', { value: error.message });
  }

  show() {
    const { words } = this.page;
    const known = Boolean(this.given);
    keep(this.unread, [this.failed, known], () => [
      this.failed ? failure(words, { what: words('optionsUnread'), why: this.failed, retry: () => this.read() })
        : known ? null : shapes(words, ['60%', '20px'], ['100%', '44px']),
    ]);
    this.body.hidden = !known;
    if (known) this.fill();
  }
}

export class WeatherArea extends OptionsArea {
  // The source that was chosen and is not stored, because its weather entity is still open.
  wants = null;

  constructor(page) {
    super(page);
    const { words } = page;
    this.hint = html('div');
    this.sources = html('div');
    this.note = html('p', { className: 'answer', attributes: { role: 'status' } });
    this.entity = pick({
      title: words('weatherEntity'),
      run: (value) => this.save({ forecast_source: 'meteoswiss' }, { weather_entity: value }).then(() => this.stored()),
      done: () => words('saved'),
      failed: (error) => this.reason(error, 'weather_entity'),
    });
    this.about = html('p', { className: 'small muted' });
    this.body.append(html('p', { textContent: words('weatherText') }), this.hint, this.sources, this.note, this.entity.root, this.about);
  }

  leave() {
    super.leave();
    this.wants = null;
    this.note.replaceChildren();
    this.entity.hush();
  }

  /** The weather entities MeteoSwiss can be read from. */
  get places() {
    const { states, entities } = this.page.hass;
    return Object.values(states).filter((s) => s.entity_id.startsWith('weather.') && entities?.[s.entity_id]?.platform === METEOSWISS);
  }

  /** It is stored, and nothing is open any more. */
  stored() {
    this.wants = null;
    this.note.replaceChildren();
    this.show();
  }

  async choose(source) {
    const { words } = this.page;
    const { forecast_source: now } = this.given;
    if (this.working || source === (this.wants ?? now)) return;
    this.wants = null;
    this.note.replaceChildren();
    // Back to what is stored: nothing is left to do.
    if (source === now) return void this.show();
    if (source === 'open_meteo' && !(await ask(this.choice.items.find((item) => item.dataset.value === source), {
      question: words('openMeteoAsk'), text: words('openMeteoAskText'), no: words('historyNo'), yes: words('openMeteoYes'), harmless: true,
    }))) return;
    const { places } = this;
    this.wants = source;
    if (source === 'meteoswiss' && places.length !== 1) {
      this.show();
      this.note.replaceChildren(mark('notice'), html('span', { textContent: words('weatherEntityOpen') }));
      this.entity.list.focus();
      return;
    }
    this.show();
    try {
      await this.save({ forecast_source: source }, source === 'meteoswiss' ? { weather_entity: places[0].entity_id } : {});
      this.stored();
      this.note.replaceChildren(...outcome({ ok: true, text: words('saved') }));
    } catch (error) {
      this.wants = null;
      this.show();
      this.note.replaceChildren(...outcome({ ok: false, text: this.reason(error, 'forecast_source') }));
    }
  }

  fill() {
    const { words } = this.page;
    const { places, given } = this;
    const now = given.forecast_source;
    const source = this.wants ?? now;
    const swiss = places.length > 0 || now === 'meteoswiss';
    // Only said, never chosen: that is up to whoever lives there (ADR-0005).
    keep(this.hint, [source, swiss], () => (source !== 'none' ? [] : [html('div', { className: 'status' },
      lines(words('suggestion', { source: SOURCES[swiss ? 'meteoswiss' : 'open_meteo'] }), words(swiss ? 'suggestSwiss' : 'suggestOpen')))]));
    keep(this.sources, swiss, () => {
      this.choice = choice({
        label: words('source'), careful: true, run: (value) => this.choose(value),
        options: [...(swiss ? ['meteoswiss'] : []), 'open_meteo', 'none'].map((value) => [value, SOURCES[value] ?? words('noSourceChosen')]),
      });
      return [this.choice.root];
    });
    this.choice.show(source);
    this.entity.root.hidden = source !== 'meteoswiss';
    const entity = now === 'meteoswiss' ? given.weather_entity ?? '' : '';
    const options = named(places);
    // Without one there is nothing to show as chosen; one that is gone is still what is stored.
    if (!options.some(([id]) => id === entity)) options.unshift([entity, entity || words('pleaseChoose')]);
    this.entity.fill({ options, value: entity, text: words('weatherEntityText') });
    const about = { open_meteo: 'aboutOpenMeteo', meteoswiss: 'aboutMeteoSwiss' }[source];
    this.about.textContent = about ? words(about) : '';
    this.about.hidden = !about;
  }
}

export class StationArea extends OptionsArea {
  constructor(page) {
    super(page);
    const { words } = page;
    const station = (value) => ({ station_entity: value || undefined });
    this.sensor = pick({
      title: words('stationSensor'),
      sure: (value) => (value ? null : {
        question: words('stationLeaveAsk'), text: words('stationLeaveText'), no: words('stationLeaveNo'), yes: words('stationLeaveYes'),
      }),
      run: (value) => this.save(station(value)).then(() => this.show()),
      done: () => words('saved'),
      failed: (error, value) => {
        const said = this.reason(error, 'station_entity');
        // The list is back at what is stored, so the sensor has to be named.
        return error.fields?.station_entity ? `${this.nameOf(value)}: ${said}` : said;
      },
    });
    this.note = html('p', { className: 'answer', attributes: { role: 'status' } });
    this.cadence = choice({
      label: words('stationCadence'), careful: true, run: (value) => this.report(value),
      options: [['several', words('stationSeveral')], ['hourly', words('stationHourly')]],
    });
    this.rhythm = html('div', {},
      html('div', { className: 'row setting' }, lines(words('stationCadence'), words('stationCadenceText')), this.cadence.root), this.note);
    this.needs = html('div', { className: 'status notice small' }, mark('notice'), html('span', { textContent: words('stationNeeds') }));
    this.body.append(
      html('p', { textContent: words('stationText') }), this.sensor.root, this.rhythm, this.needs,
      html('p', { className: 'small muted', textContent: words('stationOnly') }));
  }

  leave() {
    super.leave();
    this.note.replaceChildren();
    this.sensor.hush();
  }

  /** The value of the sensor is shown, and the card does not watch it. */
  get watches() {
    return this.given?.station_entity ? [this.given.station_entity] : [];
  }

  nameOf(id) {
    return this.page.hass.states[id]?.attributes.friendly_name ?? id;
  }

  async report(cadence) {
    if (this.working || cadence === this.given.station_cadence) return;
    this.note.replaceChildren();
    this.cadence.show(cadence);
    try {
      await this.save({ station_cadence: cadence });
      this.note.replaceChildren(...outcome({ ok: true, text: this.page.words('saved') }));
    } catch (error) {
      this.note.replaceChildren(...outcome({ ok: false, text: this.reason(error, 'station_cadence') }));
    }
    this.cadence.show(this.given.station_cadence);
  }

  /** What the sensor says now; that it says nothing is worth knowing too. */
  reading(id) {
    const { words, number, hass } = this.page;
    const { state, attributes } = hass.states[id] ?? {};
    const value = Number.parseFloat(state);
    return Number.isFinite(value) ? words('stationNow', { value: number(value), unit: attributes.unit_of_measurement ?? '' }) : words('stationSilent');
  }

  fill() {
    const { words, hass } = this.page;
    const { station_entity: station = '', station_cadence: cadence } = this.given;
    const sensors = Object.values(hass.states).filter((s) => s.entity_id.startsWith('sensor.') && hass.entities?.[s.entity_id]?.platform !== OWN);
    const is = (kind, unit) => sensors.filter(({ attributes: a }) => a.device_class === kind || a.unit_of_measurement === unit);
    const fitting = named(is('irradiance', IRRADIANCE));
    // Who has only one of these looks for it here. It is refused, with the reason.
    const light = named(is('illuminance', 'lx'));
    if (station && ![...fitting, ...light].some(([id]) => id === station)) fitting.unshift([station, this.nameOf(station)]);
    this.sensor.fill({
      value: station,
      text: station ? this.reading(station) : words('stationNone'),
      options: [['', words('notChosen')], ...fitting, ...(light.length ? [{ label: words('stationLight'), options: light }] : [])],
    });
    this.rhythm.hidden = !station;
    // Said before one is chosen; after that it is either met or an error at the field.
    this.needs.hidden = Boolean(station);
    if (!this.working) this.cadence.show(cadence);
  }
}
