// The day so far: what every panel delivered in steps of five minutes, and
// where the sun stood. Everything comes from the recorder of Home Assistant.

export const STEP_MINUTES = 5;
const STEP_MS = STEP_MINUTES * 60_000;
const DAY_MS = 86_400_000;

// Power in W, energy in kWh.
const UNITS = { mW: 0.001, W: 1, kW: 1000, MW: 1_000_000, Wh: 0.001, kWh: 1, MWh: 1000 };

/** A state as a number, power in watts and energy in kilowatt hours. */
export function numberOf(stateObj) {
  if (!stateObj || stateObj.state === '' || stateObj.state === null) return null;
  const value = Number(stateObj.state);
  if (!Number.isFinite(value)) return null;
  return value * (UNITS[stateObj.attributes?.unit_of_measurement] ?? 1);
}

/** What the clocks of a zone show at a time, as if it were UTC. */
function wallOf(time, timeZone) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', {
      timeZone,
      hourCycle: 'h23',
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
      hour: 'numeric',
      minute: 'numeric',
      second: 'numeric',
    })
      .formatToParts(time)
      .map((p) => [p.type, Number(p.value)]),
  );
  return Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second);
}

/** The moment the day `now` is in began, in the time zone of the house. */
export function midnight(now, timeZone) {
  const whole = Math.floor(now.getTime() / 1000) * 1000;
  const day = Math.floor(wallOf(whole, timeZone) / DAY_MS) * DAY_MS;
  // The clocks may change on this day, at midnight itself or by half an hour. So
  // both offsets around midnight are tried. When it comes twice, the first one
  // begins the day; when it is skipped, the day begins with the jump.
  const offsets = [day - DAY_MS, day + DAY_MS].map((time) => wallOf(time, timeZone) - time);
  const starts = offsets.map((offset) => day - offset).sort((a, b) => a - b);
  return starts.find((time) => wallOf(time, timeZone) === day) ?? starts[1];
}

/**
 * Average per step from a list of state changes, for sensors without
 * statistics. `on` and `off` become 1 and 0.
 */
export function resample(changes, start, steps, factor = 1) {
  const sums = new Array(steps).fill(0);
  const times = new Array(steps).fill(0);
  const end = start + steps * STEP_MS;
  changes.forEach((change, i) => {
    const raw = { on: 1, off: 0 }[change.s] ?? (change.s === '' ? NaN : Number(change.s));
    if (!Number.isFinite(raw)) return;
    let at = Math.max(start, (change.lu ?? change.lc) * 1000);
    const next = changes[i + 1];
    const until = Math.min(end, next ? (next.lu ?? next.lc) * 1000 : end);
    while (at < until) {
      const step = Math.floor((at - start) / STEP_MS);
      const stop = Math.min(until, start + (step + 1) * STEP_MS);
      sums[step] += raw * factor * (stop - at);
      times[step] += stop - at;
      at = stop;
    }
  });
  return sums.map((sum, i) => (times[i] ? sum / times[i] : null));
}

/** Rows of the statistics command as one value per step. */
export function fromStatistics(rows, start, steps) {
  const values = new Array(steps).fill(null);
  for (const row of rows) {
    const step = Math.round((new Date(row.start).getTime() - start) / STEP_MS);
    if (step >= 0 && step < steps && Number.isFinite(row.mean)) values[step] = row.mean;
  }
  return values;
}

/** Ask the integration something about a plant, the first one without `plantId`. */
export const ask = (hass, what, plantId) =>
  hass.callWS({ type: `bright_side/${what}`, ...(plantId ? { entry_id: plantId } : {}) });

// Steps read again when a day is continued: statistics are written late, and
// after a restart of Home Assistant later still.
const OVERLAP = 12;

const isKnown = (v) => v !== null && v !== undefined;
const seenIn = (day, id) => Boolean(day?.series[id]?.some(isKnown));

/**
 * What an answer is still short of: `empty` when none of the sensors has a value
 * although the day has begun, `holes` when one of them has none or the history
 * could not be read. Right after a start of Home Assistant both happen.
 */
export function shortOf(day, ids) {
  const without = day.steps > 0 ? ids.filter((id) => !seenIn(day, id)) : [];
  return { empty: ids.length > 0 && without.length === ids.length, holes: Boolean(day.failed) || without.length > 0 };
}

/** The promise, or an error when nothing came in time: a question must not be open for ever. */
export function within(promise, time = 60_000) {
  let timer;
  const late = new Promise((_, reject) => (timer = setTimeout(() => reject(new Error('no answer')), time)));
  return Promise.race([promise, late]).finally(() => clearTimeout(timer));
}

/**
 * Load today: { start, end, steps, series: { entity_id: [value per step] } }.
 *
 * With the `previous` answer only the last hour is read again. A sensor
 * without statistics would otherwise deliver every change of the whole day
 * every five minutes. A sensor nothing is known of is read from midnight, and
 * so is everything with `whole`: an early answer must not stay for the day.
 * Then a value that was there is not lost to an answer without it.
 */
export async function loadDay(
  hass, { power, irradiance, forecast = [] }, now = new Date(), previous = null, { whole = false } = {},
) {
  const zone = hass.config?.time_zone;
  const start = midnight(now, zone);
  const steps = Math.floor((now.getTime() - start) / STEP_MS);
  const before = previous?.start === start ? previous : null;
  const recent = before ? Math.max(0, before.steps - OVERLAP) : 0;
  const continued = (id) => !whole && seenIn(before, id);
  const fromOf = (id) => (continued(id) ? recent : 0);
  const day = {
    start,
    // Midday tomorrow lies in the next day whatever the clocks do.
    end: midnight(new Date(start + 36 * 3_600_000), zone),
    steps,
    series: {},
    history: [],
  };
  if (steps < 1) return day;
  const startOf = (from) => new Date(start + from * STEP_MS).toISOString();
  const keep = (id, values) => {
    const old = before?.series[id] ?? [];
    const from = fromOf(id);
    day.series[id] = [
      ...Array.from({ length: from }, (_, i) => old[i] ?? null),
      ...values.map((value, i) => (whole ? value ?? old[from + i] ?? null : value)),
    ];
  };
  /** One question per time from which sensors are read. */
  const perStart = (ids, read) => Promise.all([...new Set(ids.map(fromOf))].map((from) =>
    read(from, ids.filter((id) => fromOf(id) === from))));
  const measured = [...power, ...irradiance];
  const known = new Set(before?.history.filter(continued));
  const fallback = [];
  await perStart(measured.filter((id) => !known.has(id)), async (from, ids) => {
    const statistics = await hass.callWS({
      type: 'recorder/statistics_during_period',
      start_time: startOf(from),
      statistic_ids: ids,
      period: '5minute',
      types: ['mean'],
      units: { power: 'W' },
    });
    for (const id of ids) {
      if (!statistics[id]?.length && !continued(id)) fallback.push(id);
      else keep(id, fromStatistics(statistics[id] ?? [], start + from * STEP_MS, steps - from));
    }
  });
  day.history = [...measured.filter((id) => known.has(id) || fallback.includes(id)), ...forecast];
  await perStart(day.history, async (from, ids) => {
    try {
      const history = await hass.callWS({
        type: 'history/history_during_period',
        start_time: startOf(from),
        entity_ids: ids,
        minimal_response: true,
        no_attributes: true,
        significant_changes_only: false,
      });
      for (const id of ids) {
        const unit = hass.states[id]?.attributes?.unit_of_measurement;
        if (history[id]?.length || before?.series[id]) {
          keep(id, resample(history[id] ?? [], start + from * STEP_MS, steps - from, UNITS[unit] ?? 1));
        }
      }
    } catch (error) {
      // The history can be switched off while the statistics are there.
      console.warn('bright-side-card: no history', error);
      day.failed = true;
      for (const id of ids) {
        if (before?.series[id]) day.series[id] = Array.from({ length: steps }, (_, i) => before.series[id][i] ?? null);
      }
    }
  });
  return day;
}

const shared = new Map();
// How long an answer with something missing is good for.
const SHORT = 4000;

/** What was read may be old: after a lost connection, or a change of the plant. */
export function staleDays() {
  for (const entry of shared.values()) Object.assign(entry, { at: 0, whole: true, stale: true });
}

/** The day once for all cards of a page that show the same plant. */
export function sharedDay(hass, sensors) {
  const key = JSON.stringify(sensors);
  const known = shared.get(key);
  const start = midnight(new Date(), hass.config?.time_zone);
  if (known?.start === start && Date.now() - known.at < known.good) return known.promise;
  const entry = { at: Date.now(), start, day: known?.day, whole: known?.whole, good: STEP_MS / 2 };
  entry.promise = within(loadDay(hass, sensors, new Date(), known?.day, { whole: entry.whole })).then(
    (day) => {
      if (shortOf(day, [...sensors.power, ...sensors.irradiance]).holes) entry.good = SHORT;
      // Marked as old while the answer was on its way: read the whole day again.
      if (!entry.stale) entry.whole = false;
      return (entry.day = day);
    },
    (error) => {
      entry.at = 0;
      throw error;
    },
  );
  shared.set(key, entry);
  return entry.promise;
}

/**
 * The values with their gaps closed by a straight line. After a restart of
 * Home Assistant some steps are missing; the panels delivered all the same.
 * Nothing is added before the first and after the last value.
 */
export function filled(values) {
  const result = [...values];
  let last = -1;
  values.forEach((value, i) => {
    if (!isKnown(value)) return;
    if (last >= 0) {
      for (let k = last + 1; k < i; k++) {
        result[k] = values[last] + ((value - values[last]) * (k - last)) / (i - last);
      }
    }
    last = i;
  });
  return result;
}

/**
 * Energy of one sensor in kWh, of the whole day or up to a step; null when
 * nothing was recorded until then.
 */
export function energyOf(day, id, until = Infinity) {
  const values = filled(day?.series[id] ?? []).slice(0, until).filter(isKnown);
  if (!values.length) return null;
  return (values.reduce((a, b) => a + b, 0) * STEP_MINUTES) / 60 / 1000;
}

/** The last step in which one of the sensors has a value, or -1. */
export const lastStep = (day, ids) =>
  Math.max(-1, ...ids.map((id) => (day?.series[id] ?? []).findLastIndex(isKnown)));

/**
 * What a sensor said when the sun rose: the last value until then, or the
 * first of the hour after it (Home Assistant was not running). Else null.
 */
export function atSunrise(day, id, rise) {
  const values = day?.series[id];
  if (!values || !Number.isFinite(rise)) return null;
  const step = Math.floor((rise - day.start) / STEP_MS);
  return values.slice(0, step + 1).findLast(isKnown) ?? values.slice(step + 1, step + 13).find(isKnown) ?? null;
}

const QUARTER = 3;
// Inverters fall asleep in little light: with the sun below this many degrees,
// where the engine does not trust the light either, and below this share of the
// best expected quarter.
const LOW_SUN = 5;
const LITTLE = 0.02;

/**
 * A function that says whether a quarter of an hour has too little light to miss
 * a value in it. `expected` is a Map time -> value.
 */
export function dimmed({ latitude, longitude } = {}, expected = new Map()) {
  const little = LITTLE * Math.max(0, ...expected.values());
  return (time) => {
    if ((expected.get(time) ?? Infinity) <= little) return true;
    return Number.isFinite(latitude) && Number.isFinite(longitude)
      && sunAt(time + (QUARTER * STEP_MS) / 2, latitude, longitude).elevation < LOW_SUN;
  };
}

/** A forecast { ISO time: value } as Map time -> value. */
export const curveOf = (values) => new Map(Object.entries(values ?? {}).map(([at, value]) => [Date.parse(at), value]));

/**
 * Bars of a quarter of an hour from `from` to `to`: { time, value, ahead }.
 *
 * Measured is the sum of `ids`, a quarter without any value has none. What
 * lies ahead comes from `forecast`, { ISO time: value }.
 */
export function barsOf(day, ids, from, to, forecast = {}) {
  const length = QUARTER * STEP_MS;
  const ahead = curveOf(forecast);
  const series = ids.map((id) => day.series[id] ?? []).map((raw) => ({ raw, whole: filled(raw) }));
  const bars = [];
  for (let time = day.start + Math.floor((from - day.start) / length) * length; time < to; time += length) {
    const step = Math.round((time - day.start) / STEP_MS);
    const within = (values) => values.slice(step, step + QUARTER).filter(isKnown);
    if (series.some(({ raw }) => within(raw).length)) {
      const means = series.map(({ whole }) => within(whole)).filter((v) => v.length)
        .map((v) => v.reduce((a, b) => a + b, 0) / v.length);
      bars.push({ time, value: means.reduce((a, b) => a + b, 0), ahead: false });
    }
    else bars.push({ time, value: step >= day.steps - 1 ? ahead.get(time) ?? null : null, ahead: true });
  }
  return bars;
}

/**
 * Azimuth, elevation and declination of the sun in degrees. The low-precision formula of
 * the Astronomical Almanac, the same as in engine/sun.py.
 */
export function sunAt(time, latitude, longitude) {
  const rad = Math.PI / 180;
  const days = (time - Date.UTC(2000, 0, 1, 12)) / 86_400_000;
  const anomaly = (357.528 + 0.9856003 * days) * rad;
  const ecliptic =
    (280.46 + 0.9856474 * days + 1.915 * Math.sin(anomaly) + 0.02 * Math.sin(2 * anomaly)) * rad;
  const obliquity = (23.439 - 0.0000004 * days) * rad;
  const ascension = Math.atan2(Math.cos(obliquity) * Math.sin(ecliptic), Math.cos(ecliptic));
  const declination = Math.asin(Math.sin(obliquity) * Math.sin(ecliptic));
  const hours = 18.697374558 + 24.06570982441908 * days;
  const angle = (hours * 15 + longitude) * rad - ascension;
  const lat = latitude * rad;
  const elevation = Math.asin(
    Math.sin(lat) * Math.sin(declination) + Math.cos(lat) * Math.cos(declination) * Math.cos(angle),
  );
  const azimuth = Math.atan2(
    -Math.sin(angle),
    Math.tan(declination) * Math.cos(lat) - Math.sin(lat) * Math.cos(angle),
  );
  return { azimuth: (azimuth / rad + 360) % 360, elevation: elevation / rad, declination: declination / rad };
}

/** Cosine of the angle between the sun and the normal of a plane, 0 from behind. */
export function incidence({ azimuth, elevation }, plane, tilt = 90) {
  const rad = Math.PI / 180;
  if (elevation <= 0) return 0;
  const across = Math.cos(elevation * rad) * Math.sin(tilt * rad) * Math.cos((azimuth - plane) * rad);
  return Math.max(0, Math.sin(elevation * rad) * Math.cos(tilt * rad) + across);
}

// The upper edge of the sun is on the horizon, refraction included.
const HORIZON = -0.833;

/** Whether the sun is up. */
export const isUp = (time, latitude, longitude) => sunAt(time, latitude, longitude).elevation >= HORIZON;

// A sun that passes closer to the zenith than this is drawn as if the house
// stood this many degrees away from it.
const ZENITH = 10;

/**
 * The direction in which the sun is drawn.
 *
 * Below a sun that passes overhead it is due east all morning and due west all
 * afternoon: on a dial it would stand still for hours and then jump. Moving
 * the house a few degrees spreads the day out. The direction is off by less
 * than that while the sun is low, and means little when it is high.
 */
export function drawnAzimuth(time, latitude, longitude) {
  const sun = sunAt(time, latitude, longitude);
  const gap = latitude - sun.declination;
  if (Math.abs(gap) >= ZENITH) return sun.azimuth;
  return sunAt(time, sun.declination + (gap < 0 ? -ZENITH : ZENITH), longitude).azimuth;
}

/**
 * The day of the sun around `now`: { up, rise, set, from, to, path }.
 *
 * `rise` and `set` are null while the sun does not cross the horizon; `from`
 * is null when it does not come up at all. The day is the one that is going
 * on, also when the sun sets after midnight; at night it is the one that lies
 * between `start` and `end`. `path` has a direction every five minutes.
 */
export function sunDay(now, start, end, latitude, longitude) {
  const height = (time) => sunAt(time, latitude, longitude).elevation - HORIZON;
  const cross = (a, b) => {
    const rising = height(b) >= 0;
    for (let n = 0; n < 16; n++) {
      const m = (a + b) / 2;
      if (height(m) >= 0 === rising) b = m;
      else a = m;
    }
    return b;
  };
  const runs = [];
  let lit = false;
  for (let time = start - DAY_MS; time <= end + DAY_MS; time += STEP_MS) {
    const next = height(time) >= 0;
    if (next && !lit) runs.push({ rise: time > start - DAY_MS ? cross(time - STEP_MS, time) : null, set: null });
    if (!next && lit) runs.at(-1).set = cross(time - STEP_MS, time);
    lit = next;
  }
  const inside = (r) => Math.min(r.set ?? Infinity, end) - Math.max(r.rise ?? -Infinity, start);
  const up = height(now) >= 0;
  const run =
    (up && runs.find((r) => (r.rise ?? -Infinity) <= now && now <= (r.set ?? Infinity))) ||
    runs.filter((r) => inside(r) > 0).sort((a, b) => inside(b) - inside(a))[0];
  if (!run) return { up, rise: null, set: null, from: null, to: null, path: [] };
  const endless = run.rise === null || run.set === null || run.set - run.rise > DAY_MS;
  const [from, to] = endless ? [start, end] : [run.rise, run.set];
  const path = [];
  const point = (time) => path.push({ time, azimuth: drawnAzimuth(time, latitude, longitude) });
  for (let time = from; time < to; time += STEP_MS) point(time);
  point(to);
  return { up, rise: endless ? null : run.rise, set: endless ? null : run.set, from, to, path };
}
