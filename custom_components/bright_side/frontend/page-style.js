// The looks of the page. Surfaces and texts come from the theme of Home
// Assistant, blue, gold and orange from colors.js, as on the card.
//
// The steps are those all pages of this family share: text of 13, 15 and
// 18 px, spaces of 4, 8, 16 and 24 px, corners of 16 px, buttons that are
// round at their ends and at least 44 px high, content of at most 1240 px.

import { COLORS, DARK_COLORS } from './colors.js';

const SOFT = 'color-mix(in srgb, var(--primary-text-color) 7%, transparent)';
const PRESSED = 'color-mix(in srgb, var(--primary-text-color) 15%, transparent)';
// The apps of Home Assistant tell the page what the phone covers.
const covered = (side) => `var(--safe-area-inset-${side}, env(safe-area-inset-${side}, 0px))`;
const SIDES = `max(16px, (100% - 1240px) / 2, ${covered('left')}) `;
const SIDES_END = `max(16px, (100% - 1240px) / 2, ${covered('right')})`;

export const PAGE_STYLE = `
  :host { display: flex; flex-direction: column; box-sizing: border-box; min-height: 100vh; min-height: 100dvh;
    background: var(--primary-background-color); color: var(--primary-text-color);
    font-family: var(--ha-font-family-body, Roboto, sans-serif); font-size: 15px; line-height: 1.4;
    -webkit-tap-highlight-color: transparent;${COLORS}
    /* What can be used is blue on this page, whatever the theme says. */
    --primary-color: var(--bs-panel); --bs-below: 0px; }
  :host(.dark) {${DARK_COLORS} }
  :host(.below) { --bs-below: calc(65px + ${covered('bottom')}); }
  [hidden] { display: none !important; }
  h1, h2, h3, p, dl, dd { margin: 0; }
  h1, h2 { font-size: 18px; font-weight: 600; line-height: 1.3; overflow-wrap: anywhere; }
  h3 { font-size: 15px; font-weight: 600; overflow-wrap: anywhere; }
  .muted { color: var(--secondary-text-color); }
  .small { font-size: 13px; }

  /* Around the tabs */
  header { position: sticky; top: 0; z-index: 2; display: flex; flex-wrap: wrap; align-items: center; gap: 8px 16px;
    padding: calc(8px + ${covered('top')}) ${SIDES_END} 8px ${SIDES}; background: var(--primary-background-color); }
  .menu { flex: none; display: grid; place-items: center; width: 44px; height: 44px; margin: 0 -8px 0 -8px; padding: 0; border: 0;
    border-radius: 50%; background: none; color: inherit; cursor: pointer; }
  .menu svg { width: 24px; height: 24px; fill: currentColor; }
  .name { display: flex; align-items: center; gap: 8px; min-height: 44px; white-space: nowrap; }
  .name .logo { flex: none; width: 36px; height: 36px; }
  nav { display: flex; gap: 4px; padding: 4px; border-radius: 26px; background: ${SOFT}; }
  nav a { display: flex; align-items: center; gap: 8px; box-sizing: border-box; min-height: 44px; padding: 0 16px; border-radius: 22px;
    color: inherit; text-decoration: none; white-space: nowrap; }
  nav i { display: grid; }
  nav svg { width: 20px; height: 20px; fill: currentColor; }
  nav a[aria-current] { background: var(--bs-panel); color: var(--bs-on-panel); font-weight: 600; }
  select { font: inherit; color: inherit; min-height: 44px; min-width: 0; max-width: 260px; padding: 0 16px; border-radius: 22px;
    border: 1px solid var(--divider-color); background: var(--card-background-color); }
  header select { margin-inline-start: auto; }
  :host(.below) nav { position: sticky; bottom: 0; z-index: 2; justify-content: center; gap: 0; margin-top: auto;
    padding: 4px ${covered('right')} calc(4px + ${covered('bottom')}) ${covered('left')}; border-top: 1px solid var(--divider-color);
    border-radius: 0; background: var(--card-background-color); }
  :host(.below) nav a { flex: 1 1 0; min-width: 0; max-width: 168px; min-height: 56px; display: grid; align-content: center;
    justify-items: center; gap: 4px; padding: 0; border-radius: 16px; color: var(--secondary-text-color); font-size: 13px; line-height: 1.2; }
  :host(.below) nav i { padding: 2px 16px; border-radius: 14px; }
  :host(.below) nav svg { width: 24px; height: 24px; }
  :host(.below) nav a[aria-current] { background: none; color: var(--bs-accent); }
  :host(.below) nav a[aria-current] i { background: color-mix(in srgb, var(--bs-accent) 17%, transparent); }

  .notice:not(:empty) { padding: 8px ${SIDES_END} 0 ${SIDES}; }
  .notice .status { flex-wrap: wrap; }
  .notice p { flex: 1 1 200px; }
  .notice .buttons { margin: 0; }
  main { box-sizing: border-box; width: 100%; padding: 8px ${SIDES_END} 24px ${SIDES}; }
  /* The house on the right beside all the rest; on a phone it comes before the numbers. */
  main.with-card { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); grid-template-rows: auto auto 1fr; gap: 16px;
    align-items: start; }
  .with-card :is(.before, .content) { display: contents; }
  .with-card .status { grid-column: 1 / -1; }
  .with-card .card { grid-column: 2; grid-row: 2 / span 2; }
  .with-card :is(.needs, .side) { grid-column: 1; min-width: 0; }
  :host(.small) main.with-card { grid-template-columns: minmax(0, 1fr); grid-template-rows: none; }
  :host(.small) .with-card :is(.card, .needs, .side) { grid-column: 1; grid-row: auto; }
  .card { --bs-corner: 16px; --bs-edge: 1px solid var(--divider-color); min-width: 0; }
  /* Still there, as its values and pop-ups are needed, but not to be seen. */
  .card.parked { position: absolute; width: 480px; max-width: 100vw; height: 0; overflow: hidden; visibility: hidden; }
  .stack, .side, .needs { display: grid; grid-template-columns: minmax(0, 1fr); gap: 16px; }
  :is(.side, .stack, .needs) > :empty { display: none; }
  .two { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 420px), 1fr)); gap: 16px; }

  .box { box-sizing: border-box; min-width: 0; padding: 16px; border: 1px solid var(--divider-color); border-radius: 16px;
    background: var(--card-background-color); }
  .box > h2 { margin-bottom: 8px; }
  .buttons { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 8px; }
  .buttons button, .save button, .choice button, .box > a { font: inherit; box-sizing: border-box; display: inline-grid; place-items: center;
    min-height: 44px; padding: 0 16px; border: 0; border-radius: 22px; background: ${SOFT}; color: inherit; cursor: pointer;
    text-decoration: none; }
  .box > a { margin-top: 16px; }
  button.sure { box-shadow: inset 0 0 0 2px var(--error-color, #db4437); }
  :is(.buttons, .save) .main { background: var(--bs-panel); color: var(--bs-on-panel); font-weight: 600; }
  @media (hover: hover) {
    .menu:hover, nav a:not([aria-current]):hover, :is(.buttons, .choice) button:not(.main, [aria-pressed='true']):hover, .save button:not(.main):hover,
    .box > a:hover, .panel-row:hover { background: ${PRESSED}; }
    :host(.below) nav a:hover { background: none; }
    :is(.buttons, .save) .main:hover { background: var(--bs-hover); }
  }
  .menu:active, .buttons button:not(.main):active, .box > a:active, .panel-row:active { background: ${PRESSED}; }
  :is(.buttons, .save) .main:active { background: var(--bs-press); }
  :is(a, button, select, .plot):focus-visible { outline: 2px solid var(--primary-text-color); outline-offset: 2px; }
  nav a:focus-visible, .panel-row:focus-visible { outline-offset: -2px; }
  /* Not under the header, nor under the tabs at the bottom. */
  main :is(a, button, select, .plot, .note) { scroll-margin: 72px 0 calc(8px + var(--bs-below)); }
  .note { padding: 0 4px; }
  .box > .note { padding: 8px 0 0; }

  /* How something is */
  .status { display: flex; align-items: center; gap: 16px; min-width: 0; padding: 16px; border-radius: 16px; }
  .status.ok { background: rgba(132, 209, 253, 0.27); }
  .status.hint { background: rgba(255, 152, 0, 0.2); }
  .status.problem { background: rgba(219, 68, 55, 0.17); }
  .status.none { background: ${SOFT}; }
  .mark { flex: none; display: grid; place-items: center; width: 20px; height: 20px; border-radius: 50%; }
  .mark svg { width: 14px; height: 14px; fill: currentColor; }
  .mark.ok { background: #44739e; color: #fff; }
  .mark.hint { background: #ff9800; color: #212121; }
  .mark.problem { background: #db4437; color: #fff; }
  .mark.none { background: color-mix(in srgb, var(--primary-text-color) 18%, transparent); }
  .status .mark { width: 40px; height: 40px; }
  .status .mark svg { width: 24px; height: 24px; }
  .state { display: inline-flex; align-items: center; gap: 8px; }

  /* Nothing to show */
  .empty { display: grid; justify-items: center; gap: 16px; padding: 24px 16px; text-align: center; }
  .empty .logo { width: 72px; height: 72px; }
  .empty p { max-width: 480px; }
  .empty > a { margin: 0; }
  .wait.loading { animation: appear 0.2s 0.5s backwards; }
  @keyframes appear { from { opacity: 0; } }

  dl > div { display: flex; justify-content: space-between; gap: 16px; padding: 8px 0; border-top: 1px solid var(--divider-color); }
  dl > div:first-child { border-top: 0; }
  .box > dl:last-child > div:last-child { padding-bottom: 0; }
  dd { text-align: end; font-weight: 600; font-variant-numeric: tabular-nums; }

  /* Today */
  .look { padding: 16px 0; border-top: 1px solid var(--divider-color); }
  .box > h2 + .look { border-top: 0; padding-top: 0; }
  .look:last-child { padding-bottom: 0; }
  .look p { font-size: 13px; color: var(--secondary-text-color); }
  .look + .buttons { margin: 0; }
  .look ~ .buttons + .small { margin-top: 16px; }

  /* Panels */
  .bar-above { display: flex; flex-wrap: wrap; align-items: center; gap: 8px 16px; margin-bottom: 16px; }
  .choice { display: flex; flex-wrap: wrap; gap: 8px; }
  .choice button[aria-pressed='true'] { background: var(--bs-panel); color: var(--bs-on-panel); font-weight: 600; }
  .about { font-variant-numeric: tabular-nums; }
  .surfaces { columns: 2 340px; column-gap: 16px; }
  .surfaces.old { opacity: 0.4; }
  .surfaces .box { break-inside: avoid; margin-bottom: 16px; padding-inline: 8px; }
  .surfaces header { position: static; flex-wrap: nowrap; justify-content: space-between; align-items: baseline; gap: 16px; padding: 0 8px 8px;
    background: none; }
  .total { font-weight: 600; font-variant-numeric: tabular-nums; white-space: nowrap; }
  .panel-row { display: grid; grid-template-columns: minmax(2.5em, max-content) minmax(40px, 1fr) 3.6em 3.4em; align-items: center; gap: 8px; width: 100%;
    min-height: 44px; padding: 0 8px; border: 0; border-radius: 16px; background: none; font: inherit; color: inherit; text-align: start;
    cursor: pointer; }
  .panel-row span:first-child { max-width: 11em; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .track { height: 8px; border-radius: 4px; background: var(--bs-rest); overflow: hidden; }
  .track.none { visibility: hidden; }
  .track s { display: block; height: 100%; border-radius: 4px; background: var(--bs-sun); }
  .number { text-align: end; font-variant-numeric: tabular-nums; white-space: nowrap; }
  .share { color: var(--secondary-text-color); }

  /* Charts */
  .chart { margin-top: 16px; }
  .legend { display: flex; flex-wrap: wrap; gap: 4px 16px; min-height: 1.4em; font-size: 13px; font-variant-numeric: tabular-nums; }
  .key i { display: inline-block; width: 12px; height: 10px; margin-inline-end: 8px; border-radius: 2px; background: var(--bs-sun); }
  .key.for-note i { background: var(--secondary-text-color); opacity: 0.35; }
  .key.for-expected i { height: 3px; margin-bottom: 3px; background: var(--bs-moon); }
  .when { margin-inline-start: auto; font-weight: 600; }
  .plot { position: relative; height: 170px; margin-top: 8px; touch-action: pan-y; cursor: crosshair; }
  .plot svg { display: block; width: 100%; height: 100%; }
  .grid { stroke: var(--divider-color); stroke-width: 1; vector-effect: non-scaling-stroke; }
  .plot .bar { fill: var(--bs-sun); }
  .plot .out { fill: var(--secondary-text-color); opacity: 0.35; }
  .line { fill: none; stroke: var(--bs-moon); stroke-width: 2.5; stroke-linejoin: round; stroke-linecap: round; vector-effect: non-scaling-stroke; }
  .line.under { stroke: var(--card-background-color); stroke-width: 5.5; }
  .plot .mark { position: absolute; top: 0; bottom: 0; width: auto; height: auto; border-radius: 0; background: ${PRESSED}; pointer-events: none; }
  .scale { position: absolute; left: 0; top: 2px; color: var(--secondary-text-color); font-size: 13px; pointer-events: none; }
  .ticks { position: relative; height: 18px; margin-top: 4px; color: var(--secondary-text-color); font-size: 13px; font-variant-numeric: tabular-nums; }
  .ticks span { position: absolute; white-space: nowrap; }
  .facts { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 210px), 1fr)); gap: 16px 24px; margin-top: 16px; }
  .facts > div { display: block; padding: 0; border: 0; }
  .facts dt { font-size: 13px; color: var(--secondary-text-color); }
  .facts dd { text-align: start; font-weight: 400; }
  .facts b { display: block; font-size: 18px; font-weight: 600; line-height: 1.3; }
  .facts span { white-space: pre-line; font-size: 13px; color: var(--secondary-text-color); }
  .facts + p { margin-top: 16px; }

  /* Shade */
  .keys { display: flex; flex-wrap: wrap; gap: 4px 16px; margin-top: 8px; font-size: 13px; }
  .keys span { display: inline-flex; align-items: center; gap: 8px; }
  .keys svg { width: 18px; height: 18px; }
  .maps { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(100%, 320px), 1fr)); gap: 16px; }
  .maps .buttons { margin-top: 16px; }
  .sky { display: block; width: 100%; margin-bottom: 8px; }
  .sky text { fill: var(--secondary-text-color); font-size: 9px; font-weight: 600; text-anchor: middle; }
  .ground { stroke: var(--divider-color); stroke-width: 1; }
  .unknown { fill: var(--secondary-text-color); opacity: 0.55; }
  .free { fill: color-mix(in srgb, var(--bs-moon) 20%, transparent); }
  .shade { fill: var(--bs-moon); }

  /* Setup */
  .setup { display: grid; grid-template-columns: minmax(0, 2fr) minmax(0, 1fr); gap: 16px; align-items: start; }
  :host(.small) .setup { grid-template-columns: minmax(0, 1fr); }
  .arrange > .muted { margin-bottom: 16px; }
  /* Within reach wherever in the editor something was changed. */
  .save { position: sticky; bottom: var(--bs-below); display: flex; flex-wrap: wrap; align-items: center; gap: 8px; margin: 16px -16px -16px;
    padding: 8px 16px; border-top: 1px solid var(--divider-color); border-radius: 0 0 16px 16px; background: var(--card-background-color); }
  .save.empty { display: none; }
  .save p { flex: 1 1 auto; outline: none; }
  :host(.small) .save p { flex-basis: 100%; }

  /* A phone held sideways has no height to give away. */
  @media (max-height: 480px) { header { position: static; } }
`;
