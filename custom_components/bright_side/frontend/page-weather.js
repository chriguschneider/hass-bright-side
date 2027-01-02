// The tab Weather: the direct sun on every facade and whether to shade it, the
// two thresholds, and the hours of sun. Nothing is moved from here.
//
// Whether a facade is to be shaded now is what its shading sensor says, never
// worked out here: dead band and held answers included. Only "later today" and
// "until about" come from the forecast.

import { reasonOf } from './changes.js';
import { midnight, numberOf, STEP_MINUTES } from './day.js';
import { clockIn, languageOf } from './format.js';
import { mark } from './icons.js';
import { bars, topOfScale } from './page-bars.js';
import { dateIn } from './page-day.js';
import { box, failure, keep, outcome, shapes } from './page-parts.js';
import { lettersOf } from './page-sky.js';
import { html, quipped } from './picture.js';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
// The share of the threshold at which the demand ends, as in engine/demand.py.
export const RELEASE_SHARE = 0.75;
const PAST_DAYS = 30;
const SEASONS = ['summer', 'winter'];
// Fewer bars would carry their numbers above, into the dotted line.
const FEWEST_HOURS = 8;

const isKnown = (value) => value !== null && value !== undefined && Number.isFinite(value);
const reaches = (value, threshold) => Math.round(value) >= Math.round(threshold);

/**
 * What to do with a facade: { kind, key, from, to }. `kind` is 'shade', 'later',
 * 'open' or 'unknown', `key` that of the sentence.
 *
 * `demand` is the state of the shading sensor: true, false, or null when it does
 * not answer. `value` is the direct sun now or null. `outlook` is that of the
 * card with `direct` the values of this facade, `threshold` the one that holds
 * today, `over` whether the sun has set.
 */
export function adviceOf({ demand, disabled = false, value, outlook = null, direct = null, threshold = null, now = Date.now(), over = false }) {
  const said = (kind, key, times = {}) => ({ kind, key, ...times });
  if (demand === null) return said('unknown', disabled ? 'adviceDisabled' : 'adviceNoAnswer');
  const foreseen = Boolean(outlook && direct?.length && isKnown(threshold));
  const startOf = (i) => outlook.start + i * outlook.length;
  // The first quarter from `first` on in which the demand would end.
  const endFrom = (first) => {
    const end = direct.findIndex((v, i) => i >= first && !reaches(v, threshold * RELEASE_SHARE));
    return end < 0 ? null : startOf(end);
  };
  if (demand) {
    if (!isKnown(value)) return said('shade', 'adviceHeld');
    const current = foreseen ? Math.floor((now - outlook.start) / outlook.length) : -1;
    const lasts = current >= 0 && current < direct.length && reaches(direct[current], threshold * RELEASE_SHARE);
    const to = lasts ? endFrom(current + 1) : null;
    return to === null ? said('shade', 'adviceShade') : said('shade', 'adviceShadeUntil', { to });
  }
  if (foreseen) {
    const first = direct.findIndex((v, i) => startOf(i) > now && reaches(v, threshold));
    if (first >= 0) {
      const from = startOf(first);
      const to = endFrom(first + 1);
      return to === null ? said('later', 'adviceLater', { from }) : said('later', 'adviceLaterUntil', { from, to });
    }
  }
  if (over) return said('open', 'adviceSet');
  if (!isKnown(value)) return said('open', 'adviceBlind');
  if (!isKnown(threshold)) return said('open', 'adviceOpenNow');
  if (!foreseen) return said('open', 'adviceNoForecast');
  return said('open', outlook.complete ? 'adviceOpen' : 'adviceShort');
}

/** Whether a facade looks north, within 45° of it. */
export const isNorth = (azimuth) => Math.cos((azimuth * Math.PI) / 180) >= Math.SQRT1_2 - 1e-9;

/** The facades in the order the sun comes to them: east first, north last. */
export const inOrder = (facades) => [...facades].sort((a, b) => ((a.azimuth + 315) % 360) - ((b.azimuth + 315) % 360));

/**
 * The hours of the sun on a facade: { entries: [{ time, full, pale, missing,
 * current }], now }, `now` being its place in bars. Null without a day.
 */
export function hoursOnFacade({ day, sun, id, outlook = null, direct = null, now = Date.now() }) {
  if (!day || !id || sun?.from === null || sun?.from === undefined) return null;
  const begin = day.start + Math.floor((Math.max(sun.from, day.start) - day.start) / HOUR) * HOUR;
  const until = Math.min(sun.to, day.end);
  const count = Math.max(FEWEST_HOURS, Math.ceil((until - begin) / HOUR));
  const mean = (values) => {
    const known = values.filter(isKnown);
    return known.length ? known.reduce((a, b) => a + b, 0) / known.length : null;
  };
  const series = day.series[id] ?? [];
  const step = STEP_MINUTES * 60_000;
  const entries = Array.from({ length: count }, (_, i) => {
    const time = begin + i * HOUR;
    const first = Math.round((time - day.start) / step);
    const full = time <= now ? mean(series.slice(first, first + HOUR / step)) : null;
    let pale = null;
    if (full === null && time + HOUR > now && outlook && direct) {
      pale = mean(direct.filter((_, k) => {
        const at = outlook.start + k * outlook.length;
        return at >= time && at < time + HOUR;
      }));
    }
    return { time, full, pale, missing: full === null && pale === null, current: time <= now && now < time + HOUR };
  });
  const place = (now - begin) / HOUR;
  // In steps of five minutes, so that the chart is not drawn anew all the time.
  return { entries, now: place >= 0 && place <= count ? Math.round(place * 12) / 12 : null };
}

/** Start and end of the `days` local days before the one `now` is in. */
function spanOf(now, days, zone) {
  const to = midnight(new Date(now), zone);
  // Half a day off midnight, so that no change of the clocks matters.
  return { from: midnight(new Date(to - days * DAY + DAY / 2), zone), to };
}

/** The threshold that holds today, null while it is not known. */
export function thresholdOf({ hass, info }) {
  const id = info?.entities?.[info.season?.now];
  return numberOf(id ? hass.states[id] : undefined);
}

/** Every facade with its advice and its hours: [{ facade, value, threshold, advice, hours }], in the order of the sun. */
export function adviseFacades(page, now = Date.now()) {
  const { insight, hass } = page;
  const { outlook = null, values, day } = insight;
  const threshold = thresholdOf(page);
  return inOrder(insight.plant.facades).map((facade) => {
    const state = hass.states[facade.shade]?.state;
    const demand = state === 'on' ? true : state === 'off' ? false : null;
    const value = values.direct.get(facade.id) ?? null;
    const direct = outlook?.direct.get(facade.id) ?? null;
    return {
      facade, value, threshold,
      advice: adviceOf({ demand, disabled: !facade.shade, value, outlook, direct, threshold, now, over: values.over }),
      hours: hoursOnFacade({ day, sun: insight.sun, id: facade.irradiance, outlook, direct, now }),
    };
  });
}

const asked = new Map();

/**
 * The hours of sun of the days before today, as [{ date, hours }] with null for
 * a day without a value. The days do not change, so they are read once a day.
 */
export function loadSunshine(hass, id, now = Date.now()) {
  const zone = hass.config?.time_zone;
  const { from, to } = spanOf(now, PAST_DAYS, zone);
  const key = JSON.stringify([id, to]);
  if (!asked.has(key)) {
    const answer = hass.callWS({
      type: 'recorder/statistics_during_period',
      start_time: new Date(from).toISOString(),
      end_time: new Date(to).toISOString(),
      statistic_ids: [id],
      period: 'day',
      // It counts up during the day and starts over at midnight.
      types: ['change'],
      units: { duration: 'h' },
    }).then((rows) => sunshineOf(rows?.[id] ?? [], from, zone));
    answer.catch(() => asked.delete(key));
    asked.set(key, answer);
  }
  return asked.get(key);
}

export function sunshineOf(rows, from, zone) {
  // Half a day off midnight, so that no change of the clocks matters.
  const dateOf = (time) => dateIn(time + DAY / 2, zone);
  const known = new Map(rows.filter((r) => Number.isFinite(r.change))
    .map((r) => [dateOf(midnight(new Date(r.start), zone)), Math.max(0, r.change)]));
  return Array.from({ length: PAST_DAYS }, (_, i) => {
    const date = dateOf(midnight(new Date(from + i * DAY + DAY / 2), zone));
    return { date, hours: known.get(date) ?? null };
  });
}

export class WeatherTab {
  // The hours of sun of the past: { key, days } or { key, failed: { round } }.
  past = null;
  // The picked bar of every chart, so that it stays when the chart is drawn anew.
  picked = new Map();
  // How often every chart was drawn: one that was replaced is not heard any more.
  drawn = new Map();
  // The sliders of the thresholds: season -> parts.
  sliders = new Map();

  constructor(page) {
    this.page = page;
    this.status = html('section', { attributes: { role: 'status' } });
    this.facades = html('div', { className: 'facades' });
    this.limits = html('div');
    this.sun = html('div');
    this.root = html('div', { className: 'stack' }, this.status, this.facades, this.limits, this.sun);
  }

  /** The entities the card does not watch. */
  get watches() {
    const { info, insight } = this.page;
    return [...Object.values(info?.entities ?? {}), ...(insight?.plant.facades ?? []).flatMap((f) => [f.shade, f.irradiance])].filter(Boolean);
  }

  stateOf(id) {
    return id ? this.page.hass.states[id] : undefined;
  }

  threshold() {
    return thresholdOf(this.page);
  }

  update() {
    this.checkSeason();
    const advised = this.advise();
    this.fillStatus(advised);
    this.fillFacades(advised);
    this.fillThresholds();
    this.fillSunshine();
  }

  /** The season may change between two readings of the page: its sensor tells. */
  checkSeason() {
    const holds = numberOf(this.stateOf(this.page.info?.entities?.threshold));
    const said = this.threshold();
    if (holds === null || said === null || holds === said || this.asked === `${holds} ${said}`) return;
    this.asked = `${holds} ${said}`;
    this.page.refresh?.();
  }

  advise() {
    return adviseFacades(this.page);
  }

  fillStatus(advised) {
    const { words } = this.page;
    const names = (kind) => advised.filter((a) => a.advice.kind === kind).map((a) => a.facade.name).join(', ');
    const shade = names('shade');
    const unknown = names('unknown');
    const later = names('later');
    const [state, title, text] = shade ? ['notice', words('shadeNowTitle'), shade]
      : unknown ? ['unknown', words('partlyTitle'), unknown]
        : ['ok', words('nothingNowTitle'), later ? words('laterNames', { names: later }) : ''];
    keep(this.status, [state, title, text], () => {
      this.status.className = `status ${state}`;
      return [mark(state), html('div', {}, html('h2', { textContent: title }), text ? html('p', { textContent: text }) : null)];
    });
  }

  fillFacades(advised) {
    const { quips, insight } = this.page;
    const top = topOfScale(advised.flatMap((a) => [a.threshold, ...(a.hours?.entries ?? []).flatMap((e) => [e.full, e.pale])]));
    const shown = advised.map((a) => {
      const { facade, value, advice } = a;
      let said = null;
      if (quips && advice.kind === 'shade' && isKnown(value)) said = 'quipEye';
      else if (quips && isNorth(facade.azimuth) && insight.values.up && isKnown(value) && Math.round(value) === 0) said = 'quipNorth';
      return { ...a, said, top };
    });
    keep(this.facades, shown, () => shown.map((entry) => this.facade(entry)));
  }

  facade({ facade, value, threshold, advice, hours, said, top }) {
    const { words, number, clock } = this.page;
    const big = html('span', { className: 'number' });
    const caption = html('span', { className: 'say' });
    const present = () => {
      big.textContent = isKnown(value) ? `${number(value)}\u00a0W/m²` : words('tagUnknown');
      caption.textContent = words('sunNow');
    };
    present();
    const times = Object.fromEntries(['from', 'to'].filter((k) => advice[k]).map((k) => [k, clock(advice[k])]));
    const tag = { shade: 'tagShade', later: 'tagLater', open: 'tagOpen', unknown: 'tagUnknown' }[advice.kind];
    let chart = null;
    if (hours) {
      const turn = this.turnOf(facade.id);
      const entries = hours.entries.map(({ time, ...entry }) => ({ ...entry, label: clockIn(this.page.hass, time, true), name: clock(time) }));
      chart = bars({
        entries, top, small: true, unit: 'W/m²', words, write: (v) => number(v), now: hours.now, picked: this.picked.get(facade.id) ?? null,
        label: words('facadeChart', { name: facade.name }),
        series: { full: { name: words('measured') }, pale: { name: words('expected') } },
        threshold: isKnown(threshold) ? { value: threshold, name: words('thresholdKey', { value: number(threshold) }), text: '' } : null,
        onPick: (i) => {
          // A chart that is replaced loses the focus and would take the hour back.
          if (turn !== this.drawn.get(facade.id)) return;
          if (i === null) return void (this.picked.delete(facade.id), present());
          this.picked.set(facade.id, i);
          const amount = entries[i].full ?? entries[i].pale;
          big.textContent = isKnown(amount) ? `${number(amount)}\u00a0W/m²` : words('unknown');
          caption.textContent = [entries[i].name, isKnown(entries[i].pale) ? words('expected') : null].filter(Boolean).join(' · ');
        },
      });
      // So that the focus stays when the box is filled anew.
      chart.firstChild.dataset.focus = `chart-${facade.id}`;
    }
    return html('section', { className: 'box facade' },
      html('div', { className: 'top' }, html('h2', { textContent: facade.name }),
        html('span', { className: advice.kind === 'shade' ? 'tag on' : 'tag', textContent: words(tag) })),
      html('p', { className: 'small muted', textContent: words('faces', { where: lettersOf(facade.azimuth).map((w) => words(w)).join('') }) }),
      html('p', { className: 'stat' }, big, caption),
      quipped(html('p', { className: 'sentence', textContent: words(advice.key, times) }), said && words(said)),
      chart);
  }

  /** The number of the drawing of a chart that is about to be made. */
  turnOf(chart) {
    const turn = (this.drawn.get(chart) ?? 0) + 1;
    this.drawn.set(chart, turn);
    return turn;
  }

  // --- The thresholds ---------------------------------------------------------

  fillThresholds() {
    const { words, admin, info, insight, failed } = this.page;
    const entities = info?.entities;
    if (!entities) {
      this.sliders.clear();
      return void keep(this.limits, [Boolean(info), failed], () => [box(words('thresholdsTitle'), this.without(info))]);
    }
    const sensors = insight.plant.facades.map((f) => f.shade).filter(Boolean);
    keep(this.limits, [admin, entities.summer, entities.winter, sensors, info.season.by], () => {
      this.sliders.clear();
      const section = box(words('thresholdsTitle'),
        html('p', { className: 'small', textContent: words('thresholdsText') }),
        ...SEASONS.map((season) => this.setting(season)),
        html('p', {
          className: 'small muted moves',
          textContent: sensors.length ? words('movesNothing', { entities: sensors.join(', ') }) : words('movesNothingPlain'),
        }));
      section.className = 'box thresholds';
      return [section];
    });
    for (const season of SEASONS) this.showSetting(season);
  }

  /** In place of a box that the page could not be told about. */
  without(info) {
    const { words, failed } = this.page;
    if (info) return html('p', { textContent: words('needsRestart') });
    if (!failed) return shapes(words, ['100%', '80px']);
    return failure(words, { what: words('noInfo'), why: failed, retry: () => this.page.refresh() });
  }

  setting(season) {
    const { words, admin, info } = this.page;
    const { latitude = 0 } = this.page.hass.config ?? {};
    const months = (season === 'summer') === latitude >= 0 ? 'aprilSeptember' : 'octoberMarch';
    const tag = html('span', { className: 'tag on', textContent: words('appliesNow') });
    const value = html('span', { className: 'value' });
    const note = html('p', { className: 'answer', attributes: { role: 'status' } });
    const parts = { tag, value, note, input: null, moving: false, sent: null };
    if (admin) {
      const input = html('input', {
        type: 'range', attributes: { 'aria-label': words('thresholdOf', { season: words(season) }) },
      });
      input.dataset.focus = `threshold-${season}`;
      input.addEventListener('input', () => {
        parts.moving = true;
        note.replaceChildren();
        this.writeValue(parts, Number(input.value));
      });
      input.addEventListener('change', () => this.send(season, Number(input.value)));
      parts.input = input;
    }
    this.sliders.set(season, parts);
    return html('div', {},
      html('div', { className: 'setting' },
        html('span', { className: 'text' },
          html('strong', {}, html('span', { textContent: `${words(season)} ` }), tag),
          html('small', { textContent: words(info.season.by === 'entity' ? 'bySeason' : months) })),
        html('span', { className: 'control' }, parts.input, value)),
      note);
  }

  writeValue(parts, value) {
    const { words, number } = this.page;
    const text = value === null ? words('unknown') : words('thresholdValue', { value: number(value) });
    parts.value.textContent = text;
    parts.input?.setAttribute('aria-valuetext', text);
  }

  showSetting(season) {
    const parts = this.sliders.get(season);
    const { info } = this.page;
    const state = this.stateOf(info.entities[season]);
    const known = numberOf(state);
    parts.tag.hidden = info.season.now !== season;
    // Neither while it is dragged nor before Home Assistant has caught up.
    if (parts.moving) return;
    if (parts.sent && parts.sent.before !== known) parts.sent = null;
    const value = parts.sent ? parts.sent.value : known;
    const { input } = parts;
    if (input) {
      const { min = 50, max = 800, step = 10 } = state?.attributes ?? {};
      Object.assign(input, { min, max, step, disabled: known === null });
      if (value !== null) input.value = value;
    }
    this.writeValue(parts, value);
  }

  async send(season, value) {
    const { hass, words, info } = this.page;
    const parts = this.sliders.get(season);
    const id = info.entities[season];
    parts.moving = false;
    parts.sent = { value, before: numberOf(this.stateOf(id)) };
    this.writeValue(parts, value);
    try {
      await hass.callService('number', 'set_value', { entity_id: id, value });
      parts.note.replaceChildren(...outcome({ ok: true, text: words('saved') }));
    } catch (error) {
      parts.sent = null;
      parts.note.replaceChildren(...outcome({ ok: false, text: words('notSaved', { value: reasonOf(error, words) }) }));
    }
    if (this.sliders.get(season) === parts) this.showSetting(season);
  }

  // --- The hours of sun -------------------------------------------------------

  async load(key, id) {
    const { hass, round } = this.page;
    this.loading = key;
    try {
      this.past = { key, days: await loadSunshine(hass, id) };
    } catch (error) {
      console.warn('bright-side-page: no hours of sun of past days', error);
      this.past = { key, failed: { round } };
    }
    this.loading = null;
    this.fillSunshine();
  }

  fillSunshine() {
    const { words, info, hass, round } = this.page;
    const id = info?.entities?.sunshine_today;
    if (!info?.entities || !id) {
      return void keep(this.sun, [Boolean(info), Boolean(info?.entities), this.page.failed], () => [box(words('sunHours'),
        info?.entities ? html('p', { textContent: words('noSunSensor') }) : this.without(info))]);
    }
    const zone = hass.config?.time_zone;
    const key = JSON.stringify([id, dateIn(Date.now(), zone)]);
    const past = this.past?.key === key ? this.past : null;
    // What failed is asked again by its button, or when the page reads everything anew.
    if (this.loading !== key && (!past || (past.failed && past.failed.round !== round))) this.load(key, id);
    const today = numberOf(this.stateOf(id));
    keep(this.sun, [key, today, Boolean(past?.days), Boolean(past?.failed)], () => [this.sunshine(id, key, past, today)]);
  }

  sunshine(id, key, past, today) {
    const { words, number, hass } = this.page;
    const written = (hours) => (hours === null ? words('unknown') : words('hoursValue', { value: number(hours, 1) }));
    const todayRow = (more) => html('dl', {}, ...[[words('sunToday'), written(today)], ...more].map(([name, value]) =>
      html('div', {}, html('dt', { textContent: name }), html('dd', { textContent: value }))));
    if (!past) return box(words('sunHours'), shapes(words, ['100%', '180px']), todayRow([]));
    if (past.failed) {
      return box(words('sunHours'), failure(words, {
        what: words('noPastError'), why: words('noDayWhy'), retry: () => this.load(key, id),
      }), todayRow([]));
    }
    const known = past.days.map((d) => d.hours).filter((h) => h !== null);
    const count = todayRow([[words('sunDays'), words('countedOf', { count: known.length, all: PAST_DAYS })]]);
    if (!known.length) return box(words('sunHours'), html('p', { textContent: words('noSunPast') }), count);

    const average = known.reduce((a, b) => a + b, 0) / known.length;
    const big = html('span', { className: 'number' });
    const caption = html('span', { className: 'say' });
    const overall = () => {
      big.textContent = written(average);
      caption.textContent = words('sunAverage');
    };
    overall();
    const format = (options) => new Intl.DateTimeFormat(languageOf(hass), { ...options, timeZone: 'UTC' });
    const [short, long] = [format({ day: 'numeric', month: 'numeric' }), format({ day: 'numeric', month: 'long' })];
    const entries = past.days.map(({ date, hours }) => {
      const noon = new Date(`${date}T12:00:00Z`);
      return { label: short.format(noon), name: long.format(noon), full: hours, missing: hours === null };
    });
    const turn = this.turnOf('sun');
    const chart = bars({
      entries, words, unit: 'h', write: (v) => number(v, 1), label: words('sunLabel'), picked: this.picked.get('sun') ?? null,
      series: { full: { name: words('sunKey') } },
      onPick: (i) => {
        if (turn !== this.drawn.get('sun')) return;
        if (i === null) return void (this.picked.delete('sun'), overall());
        this.picked.set('sun', i);
        big.textContent = written(entries[i].full);
        caption.textContent = words('sunOn', { date: entries[i].name });
      },
    });
    chart.firstChild.dataset.focus = 'chart-sun';
    return box(words('sunHours'), html('p', { className: 'stat' }, big, caption), chart, count);
  }
}
