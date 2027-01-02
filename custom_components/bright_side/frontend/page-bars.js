// The bars over time of the page, as the shared design describes them under
// "Statistics". The text is HTML, so it is 12 px at every width; only the
// dashed line is drawn into a picture that is stretched.
//
// BARS_STYLE has to be in the styles around the element; its colours are the
// variables of colors.js and of Home Assistant.

import { isPlain } from './look.js';
import { html, svg } from './picture.js';
import { textFor } from './text.js';

const LABELS = 7;
const VALUES = 7;
const STEPS = 5;
// Colours of the three parts of a sum, when the caller names none.
const PARTS = ['sun', 'panel', 'other'];
const KEYS = { ArrowLeft: -1, ArrowRight: 1, ArrowDown: -1, ArrowUp: 1, PageDown: -4, PageUp: 4, Home: -Infinity, End: Infinity };

const HATCH = 'repeating-linear-gradient(135deg, var(--bs-soft-strong) 0 2px, transparent 2px 7px)';

export const BARS_STYLE = `
  .bars { position: relative; --bars-height: 160px; margin-top: 16px; font-variant-numeric: tabular-nums; }
  .bars.small { --bars-height: 80px; margin-top: 12px; }
  .bars.with-values { padding-top: 18px; }
  /* Around all of it, so that the ring does not run through the values above. */
  .bars:has(> .area:focus-visible) { outline: 2px solid var(--bs-act-text, var(--primary-color)); outline-offset: 4px; border-radius: 4px; }
  .bars .area:focus-visible { outline: none; }
  .bars .area { position: relative; display: grid; grid-auto-flow: column; grid-auto-columns: minmax(0, 1fr); height: var(--bars-height);
    border-bottom: 1px solid var(--divider-color); touch-action: pan-y; cursor: crosshair; }
  .bars .column { position: relative; display: flex; align-items: flex-end; justify-content: center; gap: 1px; padding: 0 9%; min-width: 0; }
  .bars .column > i { flex: 1 1 0; min-width: 0; max-width: 72px; border-radius: 3px 3px 0 0; }
  .bars .pile { flex-direction: column-reverse; align-items: center; justify-content: flex-start; gap: 0; }
  .bars .pile > i { flex: none; width: 100%; border-radius: 0; }
  .bars .pile > i.last { border-radius: 3px 3px 0 0; }
  .bars .column.unknown, .bars .bar-legend .unknown { background: ${HATCH}; }
  /* A line below the axis, so that it shows however narrow the bars are. */
  .bars .column.again::after { content: ''; position: absolute; left: 8%; right: 8%; bottom: -5px; height: 3px; background: var(--secondary-text-color); }
  .bars .bar-legend i.again { height: 3px; border-radius: 0; background: var(--secondary-text-color); }
  .bars .column > b { position: absolute; left: -10px; right: -10px; margin-bottom: 3px; text-align: center; color: var(--secondary-text-color);
    font-size: 12px; font-weight: 400; line-height: 1.2; white-space: nowrap; pointer-events: none; }
  .bars.reading .column:not(.read) { opacity: 0.4; }
  .bars .tone-sun { --tone: var(--bs-sun); }
  .bars .tone-panel { --tone: var(--bs-panel); }
  .bars .tone-moon { --tone: var(--bs-moon); }
  .bars .tone-other { --tone: var(--secondary-text-color); }
  .bars .tone-text { --tone: var(--primary-text-color); }
  .bars .tone-battery { --tone: var(--bs-battery); }
  .bars .tone-grid { --tone: var(--bs-grid); }
  .bars i[class*='tone-'] { background: var(--tone); }
  .bars i.faded { opacity: 0.38; }
  .bars svg { position: absolute; inset: 0; width: 100%; height: 100%; overflow: visible; pointer-events: none; }
  .bars svg path { fill: none; stroke: var(--tone); stroke-width: 2; stroke-dasharray: 7 5; stroke-linejoin: round; vector-effect: non-scaling-stroke; }
  .bars .limit { position: absolute; left: 0; right: 0; border-top: 2px dotted var(--primary-text-color); pointer-events: none; }
  .bars .limit span { position: absolute; right: 0; bottom: 4px; padding: 0 4px; border-radius: 4px; color: var(--secondary-text-color);
    background: var(--card-background-color); font-size: 12px; white-space: nowrap; }
  .bars .now { position: absolute; top: -6px; bottom: 0; width: 2px; margin-left: -1px; background: var(--bs-now);
    box-shadow: 0 0 0 1px var(--card-background-color, #fff); pointer-events: none; }
  .bars .now::before { content: ''; position: absolute; top: -4px; left: -4px; width: 10px; height: 10px; border-radius: 50%; background: var(--bs-now); }
  .bars .scale { position: relative; height: 22px; color: var(--secondary-text-color); font-size: 12px; }
  .bars .scale span { position: absolute; top: 4px; transform: translateX(-50%); white-space: nowrap; }
  .bars .scale .current { color: var(--primary-text-color); font-weight: 600; }
  .bars .bar-legend { display: flex; flex-wrap: wrap; gap: 4px 16px; margin-top: 6px; color: var(--secondary-text-color); font-size: 13px; }
  .bars .bar-legend span { display: inline-flex; align-items: center; gap: 6px; }
  .bars .bar-legend i { flex: none; width: 14px; height: 10px; border-radius: 3px; }
  .bars .bar-legend i.unknown { box-sizing: border-box; border: 1px solid var(--bs-soft-strong); }
  .bars .bar-legend i.dashed, .bars .bar-legend i.dotted { height: 0; border-radius: 0; background: none; border-top: 2px dashed var(--tone); }
  .bars .bar-legend i.dotted { border-top: 2px dotted var(--primary-text-color); }
  .bars .spoken { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
`;

const isKnown = (value) => Number.isFinite(value);
const sizeOf = (value) => (isKnown(value) ? Math.max(0, value) : 0);
const percent = (share) => `${Number((share * 100).toFixed(2))}%`;
const inNumbers = (value) => new Intl.NumberFormat(undefined, { maximumFractionDigits: 1 }).format(value);

/** The value at the upper edge: a few round steps that hold all of `values`; 1 without anything above 0. */
export function topOfScale(values) {
  const most = Math.max(0, ...values.filter(isKnown));
  if (!most) return 1;
  const rough = most / STEPS;
  const power = 10 ** Math.floor(Math.log10(rough));
  const step = power * [1, 2, 2.5, 5, 10].find((m) => m * power >= rough * (1 - 1e-9));
  return Number((Math.ceil(most / step - 1e-9) * step).toPrecision(12));
}

/** Which of `count` bars have their name below: at most seven, evenly apart, the current one among them. */
export function labelled(count, current = -1) {
  const every = Math.max(1, Math.ceil(count / LABELS));
  const first = current >= 0 ? current % every : 0;
  return Array.from({ length: Math.ceil(Math.max(0, count - first) / every) }, (_, i) => first + i * every);
}

/** What is drawn for the entries: { key, name, tone, faded, values }. */
function seriesOf(entries, series) {
  const one = (key, values, { name, tone, faded }) => ({ key, name, tone, faded, values });
  const count = Math.max(0, ...entries.map((e) => e.parts?.length ?? 0));
  if (count) {
    return Array.from({ length: Math.min(count, PARTS.length) }, (_, k) =>
      one('part', entries.map((e) => e.parts?.[k]), { tone: PARTS[k], faded: false, ...series.parts?.[k] }));
  }
  // The comparison comes first: it stands left of what it is compared with.
  return ['pale', 'full']
    .map((key) => ({ ...one(key, entries.map((e) => e[key]), { tone: 'sun', faded: key === 'pale', ...series[key] }), keep: series[key]?.keep }));
}

/**
 * Bars over time.
 *
 * `entries`: [{ label, name, full, pale, parts, missing, current }]. `label`
 * stands below, `name` (or else the label) is what a screen reader says.
 * `full` is what is so, `pale` what is expected or compared with; they stand
 * beside each other as soon as one bar has both. `parts` are up to three
 * values on top of each other instead. `missing` hatches the bar: what is not
 * a number there is unknown, and never 0. `again` marks the bar as one that was
 * recalculated. `ahead` draws a bar pale that is still to come, named by
 * `series.expected`. `numbers: false` writes no values above the bars.
 *
 * `series` says what they are: { full, pale, parts: [] }, each { name, tone,
 * faded }, `tone` being 'sun', 'panel', 'moon', 'battery', 'grid', 'other' or
 * 'text'. Without a name there is no entry in the legend. `series.expected` names
 * the pale bars of a sum that come after `now`.
 * `line`: { values, name, tone }, dashed over the bars.
 * `threshold`: { value, name, text }, dotted, with its value.
 * `top` is the value at the upper edge, for charts that share a scale. With
 * `beside` both places are kept also without a value, so that the bars of two
 * charts are as wide; a series with `keep` stays in the legend then. `picked`
 * is the bar that is picked from the start.
 * `now`: a place in bars (2.5 is the middle of the third) or null. In a sum
 * the bars after it are pale, as they are still to come.
 * `label` says what the chart shows, `write` writes a number, `words` are
 * those of the page.
 *
 * A bar is picked by pointing at it or with the arrow keys; `onPick(index)`
 * then lets the caller show its value, `onPick(null)` takes it back.
 */
export function bars({
  entries, series = {}, line = null, threshold = null, now = null, unit = '', small = false, onPick = () => {},
  label = '', write = inNumbers, words = textFor('en'), top: given = null, beside: both = false, picked: first = null, numbers = true,
}) {
  const count = entries.length;
  const pile = entries.some((e) => e.parts?.length);
  const all = seriesOf(entries, series);
  const drawn = pile || both ? all : all.filter((s) => s.values.some(isKnown));
  const total = (i) => drawn.reduce((sum, s) => sum + sizeOf(s.values[i]), 0);
  // Two places only where something is compared; measured up to now and expected after it share one.
  const beside = !pile && (both || entries.some((e) => isKnown(e.full) && isKnown(e.pale)));
  const highest = (i) => (pile ? total(i) : Math.max(0, ...drawn.map((s) => sizeOf(s.values[i]))));
  const lined = line?.values.some(isKnown) ?? false;
  const top = given ?? topOfScale([...entries.map((_, i) => highest(i)), ...(line?.values ?? []), threshold?.value]);
  const withUnit = (value) => [write(value), unit].filter(Boolean).join('\u00a0');
  const current = entries.findIndex((e) => e.current);
  // A line would run through the numbers above the bars.
  const values = numbers && count <= VALUES && !lined;

  const columns = entries.map((entry, i) => {
    const pieces = drawn.map((s) => {
      const value = sizeOf(s.values[i]);
      // Side by side every series keeps its place, so that the bars line up.
      if (!value && !beside) return null;
      const faded = s.faded || entry.ahead || (pile && now !== null && i > now);
      const bar = html('i', { className: value ? `tone-${s.tone}${faded ? ' faded' : ''}` : '' });
      bar.style.height = percent(value / top);
      return bar;
    }).filter(Boolean);
    if (pile && pieces.length) pieces.at(-1).className += ' last';
    const column = html('span', { className: `column${pile ? ' pile' : ''}${entry.missing ? ' unknown' : ''}${entry.again ? ' again' : ''}` }, ...pieces);
    const said = pile ? (entry.missing || !entry.parts?.some(isKnown) ? null : total(i)) : [entry.full, entry.missing ? null : entry.pale].find(isKnown);
    if (values && isKnown(said)) {
      const number = html('b', { textContent: write(said) });
      number.style.bottom = percent(highest(i) / top);
      column.append(number);
    }
    return column;
  });

  const area = html('div', {
    className: 'area', tabIndex: 0,
    attributes: { role: 'slider', 'aria-label': label, 'aria-valuemin': 0, 'aria-valuemax': Math.max(0, count - 1) },
  }, ...columns);

  if (lined) {
    let path = '';
    let open = false;
    line.values.slice(0, count).forEach((value, i) => {
      if (isKnown(value)) {
        const point = `${(((i + 0.5) / count) * 100).toFixed(2)} ${(100 - (sizeOf(value) / top) * 100).toFixed(2)}`;
        // A value between two gaps still shows, as a dot.
        const alone = !open && !isKnown(line.values[i + 1]);
        path += `${open ? 'L' : 'M'}${point}${alone ? 'h0.01' : ''}`;
      }
      open = isKnown(value);
    });
    area.append(svg('svg', { viewBox: '0 0 100 100', preserveAspectRatio: 'none', 'aria-hidden': 'true', class: `tone-${line.tone ?? 'text'}` },
      svg('path', { d: path, 'stroke-linecap': 'round' })));
  }
  if (isKnown(threshold?.value)) {
    const limit = html('div', { className: 'limit' }, html('span', { textContent: threshold.text ?? withUnit(threshold.value) }));
    limit.style.bottom = percent(sizeOf(threshold.value) / top);
    area.append(limit);
  }
  if (now !== null && now >= 0 && now <= count) {
    const moment = html('div', { className: 'now' });
    moment.style.left = percent(now / count);
    area.append(moment);
  }

  const scale = html('div', { className: 'scale', attributes: { 'aria-hidden': 'true' } }, ...labelled(count, current).map((i) => {
    const name = html('span', { textContent: entries[i].label, className: i === current ? 'current' : '' });
    name.style.left = percent((i + 0.5) / count);
    return name;
  }));

  const key = (className, name) => (name ? html('span', {}, html('i', { className }), html('span', { textContent: name })) : null);
  const keys = [
    // From the bottom of a sum upwards; otherwise what is so before what it is compared with.
    ...(pile ? drawn : [...drawn].reverse()).filter((s) => s.keep || s.values.some((v) => sizeOf(v) > 0))
      .map((s) => key(`tone-${s.tone}${s.faded ? ' faded' : ''}`, s.name)),
    // A bar to come is pale, which is named: a sum after now, or one that says so.
    entries.some((e, i) => (e.ahead || (pile && now !== null && i > now)) && highest(i) > 0) ? key('tone-other faded', series.expected?.name) : null,
    lined ? key(`dashed tone-${line.tone ?? 'text'}`, line.name) : null,
    isKnown(threshold?.value) ? key('dotted', threshold.name) : null,
    entries.some((e) => e.missing) ? key('unknown', words('noData')) : null,
    entries.some((e) => e.again) ? key('again', words('recalculated')) : null,
  ].filter(Boolean);

  // Everything in words, for who does not see the bars.
  const known = drawn.filter((s) => s.values.some(isKnown));
  const heads = [...(pile ? known : known.reverse()), ...(lined ? [line] : [])];
  const cell = (entry, value) => (isKnown(value) ? withUnit(value) : entry.missing ? words('unknown') : '–');
  const rows = entries.map((entry, i) => {
    // A bar of which nothing at all is known says so, whatever the series are.
    const cells = heads.length ? heads.map((s) => cell(entry, s.values[i])) : [cell(entry, null)];
    return { name: [entry.name ?? entry.label, entry.again ? words('recalculated') : null].filter(Boolean).join(', '), cells };
  });
  const head = (textContent, scope) => html('th', { textContent, attributes: { scope } });
  // In a box of its own: a table is never narrower than what it holds.
  const table = html('div', { className: 'spoken' }, html('table', {},
    html('caption', { textContent: [label, isKnown(threshold?.value) ? [threshold.name, withUnit(threshold.value)].filter(Boolean).join(' ') : null].filter(Boolean).join(', ') }),
    html('thead', {}, html('tr', {}, html('td'), ...heads.map((s) => head(s.name ?? '', 'col')))),
    html('tbody', {}, ...rows.map((row) => html('tr', {}, head(row.name, 'row'), ...row.cells.map((textContent) => html('td', { textContent })))))));

  const kind = `bars${small ? ' small' : ''}${values ? ' with-values' : ''}`;
  const root = html('div', { className: kind }, area, scale, keys.length ? html('div', { className: 'bar-legend', attributes: { 'aria-hidden': 'true' } }, ...keys) : null, table);

  let at = null;
  const show = (next) => {
    const picked = next === null ? null : rows[next];
    root.className = picked ? `${kind} reading` : kind;
    columns.forEach((column, i) => {
      column.classList.toggle('read', i === next);
    });
    area.setAttribute('aria-valuenow', next ?? 0);
    area.setAttribute('aria-valuetext', picked
      ? `${picked.name}: ${picked.cells.map((value, k) => [heads[k]?.name, value].filter(Boolean).join(' ')).join(', ')}`
      : label);
  };
  const pick = (next) => {
    if (next === at) return;
    at = next;
    show(next);
    onPick(next);
  };
  show(null);
  pick(first);

  const point = (event) => {
    const { left, width } = area.getBoundingClientRect();
    if (count && width) pick(Math.min(count - 1, Math.max(0, Math.floor(((event.clientX - left) / width) * count))));
  };
  area.addEventListener('pointermove', point);
  area.addEventListener('pointerdown', point);
  area.addEventListener('pointerleave', (event) => {
    // A finger that is lifted leaves too; its answer stays to be read.
    if (event.pointerType === 'mouse') pick(null);
  });
  // The finger scrolls the page instead.
  area.addEventListener('pointercancel', () => pick(null));
  area.addEventListener('blur', () => pick(null));
  area.addEventListener('keydown', (event) => {
    if (!isPlain(event)) return;
    // Without a picked bar Escape is left to a dialog around the chart.
    if (event.key === 'Escape' && at !== null) {
      event.preventDefault();
      event.stopPropagation();
      pick(null);
      return;
    }
    const by = KEYS[event.key];
    if (!by || !count) return;
    event.preventDefault();
    const from = at ?? (by > 0 ? -1 : count);
    pick(Math.min(count - 1, Math.max(0, from + by)));
  });
  return root;
}
