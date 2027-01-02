// The boxes of Today: their looks, shared by the page and by the cards for a
// dashboard (`bright-side-tile-card`). The variables are those of colors.js and
// of Home Assistant. Nothing here may change how the page looks without the
// cards looking the same.

/** Headings, paragraphs and what is said beside them. */
export const TEXT_STYLE = `
  h1, h2, h3, p, dl, dd { margin: 0; }
  h1, h2 { font-size: 18px; font-weight: 600; line-height: 1.3; overflow-wrap: anywhere; outline: none; }
  strong { font-weight: 600; }
  small, .small { font-size: 13px; }
  .muted, small { color: var(--secondary-text-color); }`;

/** A box and its title. */
export const BOX_STYLE = `
  .box { box-sizing: border-box; min-width: 0; padding: 16px; border: 1px solid var(--divider-color); border-radius: 16px;
    background: var(--card-background-color); }
  .box > h2, .top { margin-bottom: 8px; }
  .top { display: flex; align-items: baseline; gap: 8px 16px; }
  .top h2 { flex: 1; min-width: 0; }
  .value { font-weight: 600; font-variant-numeric: tabular-nums; white-space: nowrap; }
  .box > .button { margin-top: 16px; }
  .box > .failure:not(:last-child) { margin-bottom: 16px; }`;

/** A row: mark, two lines, and a value, a button or an arrow. */
export const ROW_STYLE = `
  /* Mark, two lines, and a value, a button or an arrow */
  .row { display: flex; align-items: center; gap: 12px; box-sizing: border-box; width: 100%; min-height: 44px; padding: 8px 0;
    border-top: 1px solid var(--divider-color); color: inherit; text-decoration: none; }
  .row:first-child, h2 + .row { border-top: 0; }
  .text { flex: 1; min-width: 0; overflow-wrap: anywhere; }
  .text :is(strong, small) { display: block; }
  .row > .symbol:last-child { color: var(--secondary-text-color); }
  .round { flex: none; display: grid; place-items: center; width: 36px; height: 36px; border-radius: 50%; background: var(--bs-soft); }`;

/** Names and values, one below the other. */
export const LIST_STYLE = `
  dl > div { display: flex; justify-content: space-between; gap: 16px; padding: 8px 0; border-top: 1px solid var(--divider-color); }
  dl > div:first-child { border-top: 0; }
  .box > dl:last-child > div:last-child { padding-bottom: 0; }
  dd { text-align: end; font-weight: 600; font-variant-numeric: tabular-nums; }
  .muted + dl { margin-top: 8px; }
  .day-chart + dl { margin-top: 12px; border-top: 1px solid var(--divider-color); }`;

/** The number of a day, or of the picked hour, and the sentence below it. */
export const STAT_STYLE = `
  /* The number of a day, or of the picked hour, and the sentence below it */
  .stat { font-variant-numeric: tabular-nums; }
  .stat .number { display: block; text-align: start; font-size: 32px; font-weight: 600; line-height: 1.1; }
  .stat .say { display: block; min-height: 1.4em; font-size: 13px; color: var(--secondary-text-color); }
  /* A picked hour says more: its room is kept, so that the chart stays where it is. */
  :host(.small) .stat .say { min-height: 2.8em; }`;

/** The box "Now": the big number, how it divides, and a row for every part. */
export const NOW_STYLE = `
  /* Now: the big number, how it divides, and a row for every part */
  .flow { display: flex; align-items: baseline; flex-wrap: wrap; gap: 4px 8px; }
  .flow .symbol { align-self: center; width: 28px; height: 28px; color: var(--bs-sun); }
  .flow .number { font-size: 32px; font-weight: 600; line-height: 1.1; }
  .flow .say { font-size: 13px; color: var(--secondary-text-color); }
  .split { display: flex; gap: 2px; height: 14px; border-radius: 7px; overflow: hidden; margin: 12px 0 8px; background: var(--bs-soft); }
  .split i, .dot { background: var(--tone); }
  .dot { flex: none; width: 10px; height: 10px; border-radius: 3px; }
  .tone-sun { --tone: var(--bs-sun); }
  .tone-battery { --tone: var(--bs-battery); }
  .tone-grid { --tone: var(--bs-grid); }
  .row > .value:last-child { text-align: end; }
  .flow + .row { margin-top: 8px; }`;

/** A tile: a box that leads on. */
export const TILE_STYLE = `
  .tile { display: flex; flex-direction: column; gap: 2px; color: inherit; text-decoration: none; }
  .tile .top { display: flex; align-items: center; gap: 8px; margin-bottom: 8px; }
  .tile .top strong { flex: 1; min-width: 0; }
  .tile .top .symbol:last-child { color: var(--secondary-text-color); }
  .tile .number { font-size: 32px; font-weight: 600; line-height: 1.2; text-align: start; white-space: normal; }
  .tile .number b { font-weight: 600; }
  .tile .number small { font-size: 13px; font-weight: 400; color: var(--secondary-text-color); }
  .tile .pic { margin-top: auto; pointer-events: none; }
  .tile .bars .scale, .tile .bars .bar-legend { display: none; }
  @media (hover: hover) { a.tile:hover { background: var(--bs-soft); } }
  a.tile:focus-visible { outline: 2px solid var(--bs-act-text); outline-offset: 2px; }`;
