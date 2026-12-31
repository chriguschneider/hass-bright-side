// The day so far: what every panel delivered in steps of five minutes, and
// where the sun stood. Everything comes from the recorder of Home Assistant.

export const STEP_MINUTES = 5;
const STEP_MS = STEP_MINUTES * 60_000;

const WATTS = { mW: 0.001, W: 1, kW: 1000, MW: 1_000_000 };

/** A state as a number, in watts when its unit is one of power. */
export function numberOf(stateObj) {
  if (!stateObj || stateObj.state === '' || stateObj.state === null) return null;
  const value = Number(stateObj.state);
  if (!Number.isFinite(value)) return null;
  return value * (WATTS[stateObj.attributes?.unit_of_measurement] ?? 1);
}

/** Midnight of the day `now` is in, in the time zone of the house. */
export function midnight(now, timeZone) {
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
      .formatToParts(now)
      .map((p) => [p.type, Number(p.value)]),
  );
  const wall = Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second);
  const offset = wall - Math.floor(now.getTime() / 1000) * 1000;
  let start = Date.UTC(parts.year, parts.month - 1, parts.day) - offset;
  // The clocks changed since midnight: one hour more or less has passed.
  const hour = Number(
    new Intl.DateTimeFormat('en-US', { timeZone, hourCycle: 'h23', hour: 'numeric' }).format(start),
  );
  if (hour) start += hour > 12 ? (24 - hour) * 3_600_000 : -hour * 3_600_000;
  return start;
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

/** Ask the integration what the plant is. */
export const loadPlant = (hass) => hass.callWS({ type: 'bright_side/layout' });

// Steps read again when a day is continued: statistics are written late, and
// after a restart of Home Assistant later still.
const OVERLAP = 12;

/**
 * Load today: { start, end, steps, series: { entity_id: [value per step] } }.
 *
 * With the `previous` answer only the last hour is read again. A sensor
 * without statistics would otherwise deliver every change of the whole day
 * every five minutes.
 */
export async function loadDay(hass, { power, irradiance, shade }, now = new Date(), previous = null) {
  const zone = hass.config?.time_zone;
  const start = midnight(now, zone);
  const steps = Math.floor((now.getTime() - start) / STEP_MS);
  const before = previous?.start === start ? previous : null;
  const from = before ? Math.max(0, before.steps - OVERLAP) : 0;
  const day = {
    start,
    // Midday tomorrow lies in the next day whatever the clocks do.
    end: midnight(new Date(start + 36 * 3_600_000), zone),
    steps,
    series: {},
    history: before?.history ?? null,
  };
  if (steps < 1) return day;
  const begin = start + from * STEP_MS;
  const startTime = new Date(begin).toISOString();
  const keep = (id, values) => {
    day.series[id] = [...(before?.series[id] ?? new Array(from).fill(null)).slice(0, from), ...values];
  };
  const measured = [...power, ...irradiance];
  const statistics = measured.length
    ? await hass.callWS({
        type: 'recorder/statistics_during_period',
        start_time: startTime,
        statistic_ids: measured,
        period: '5minute',
        types: ['mean'],
        units: { power: 'W' },
      })
    : {};
  day.history ??= [...measured.filter((id) => !statistics[id]?.length), ...shade];
  for (const id of measured) {
    if (!day.history.includes(id)) keep(id, fromStatistics(statistics[id] ?? [], begin, steps - from));
  }
  if (!day.history.length) return day;
  try {
    const history = await hass.callWS({
      type: 'history/history_during_period',
      start_time: startTime,
      entity_ids: day.history,
      minimal_response: true,
      no_attributes: true,
      significant_changes_only: false,
    });
    for (const id of day.history) {
      const unit = hass.states[id]?.attributes?.unit_of_measurement;
      if (history[id]?.length || before?.series[id]) {
        keep(id, resample(history[id] ?? [], begin, steps - from, WATTS[unit] ?? 1));
      }
    }
  } catch (error) {
    // The history can be switched off while the statistics are there.
    console.warn('bright-side-card: no history', error);
  }
  return day;
}

const shared = new Map();

/** The day once for all cards of a page that show the same plant. */
export function sharedDay(hass, sensors) {
  const key = JSON.stringify(sensors);
  const known = shared.get(key);
  if (known && Date.now() - known.at < STEP_MS / 2) return known.promise;
  const entry = { at: Date.now(), day: known?.day };
  entry.promise = loadDay(hass, sensors, new Date(), known?.day).then(
    (day) => (entry.day = day),
    (error) => {
      entry.at = 0;
      throw error;
    },
  );
  shared.set(key, entry);
  return entry.promise;
}

/** Energy of one sensor so far, in kWh; null when nothing was recorded. */
export function energyOf(day, id) {
  const values = (day?.series[id] ?? []).filter((v) => v !== null);
  if (!values.length) return null;
  return (values.reduce((a, b) => a + b, 0) * STEP_MINUTES) / 60 / 1000;
}

/** First and last step in which the plant delivered, or null. */
export function daylight(day, ids) {
  if (!day) return null;
  const lit = (step) => ids.some((id) => (day.series[id]?.[step] ?? 0) >= 1);
  let first = 0;
  while (first < day.steps && !lit(first)) first++;
  if (first >= day.steps) return null;
  let last = day.steps - 1;
  while (!lit(last)) last--;
  return { first, last };
}

/**
 * Azimuth and elevation of the sun in degrees. The low-precision formula of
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
  return { azimuth: (azimuth / rad + 360) % 360, elevation: elevation / rad };
}
