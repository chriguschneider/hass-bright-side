// The looks of the page. Surfaces and texts come from the theme of Home
// Assistant, blue and gold from colors.js, as on the card.

import { COLORS, DARK_COLORS } from './colors.js';

const SOFT = 'color-mix(in srgb, var(--primary-text-color) 7%, transparent)';
const PRESSED = 'color-mix(in srgb, var(--primary-text-color) 15%, transparent)';

export const PAGE_STYLE = `
  :host { display: block; box-sizing: border-box; min-height: 100%; background: var(--primary-background-color);
    color: var(--primary-text-color); font-family: var(--ha-font-family-body, Roboto, sans-serif); font-size: 15px; line-height: 1.45;
    -webkit-tap-highlight-color: transparent;${COLORS} }
  :host(.dark) {${DARK_COLORS} }
  [hidden] { display: none !important; }
  h2, h3, p, dl, dd { margin: 0; }
  h2 { font-size: 17px; font-weight: 600; line-height: 1.3; overflow-wrap: anywhere; }
  h3 { font-size: 15px; font-weight: 600; overflow-wrap: anywhere; }
  .muted { color: var(--secondary-text-color); }

  /* Around the tabs */
  .top { position: sticky; top: 0; z-index: 2; display: flex; align-items: center; gap: 8px; box-sizing: border-box;
    padding: calc(10px + env(safe-area-inset-top)) max(16px, (100% - 1240px) / 2) 10px; background: var(--primary-background-color); }
  .menu { flex: none; display: grid; place-items: center; width: 44px; height: 44px; margin: 0 -4px 0 -8px; padding: 0; border: 0;
    border-radius: 50%; background: none; color: inherit; cursor: pointer; }
  .menu svg { width: 24px; height: 24px; fill: currentColor; }
  nav { display: flex; gap: 2px; min-width: 0; padding: 4px; border-radius: 16px; background: ${SOFT}; overflow-x: auto;
    scrollbar-width: none; overscroll-behavior-x: contain; }
  nav a { flex: none; display: grid; place-items: center; min-height: 36px; padding: 0 16px; border-radius: 12px; color: inherit;
    text-decoration: none; white-space: nowrap; }
  nav a[aria-current] { background: var(--bs-panel); color: var(--bs-on-panel); font-weight: 600; }
  select { font: inherit; color: inherit; min-height: 44px; min-width: 0; max-width: 260px; padding: 0 12px; border-radius: 12px;
    border: 1px solid var(--divider-color); background: var(--card-background-color); }
  .top select { margin-inline-start: auto; }

  main { box-sizing: border-box; padding: 6px max(16px, (100% - 1240px) / 2) calc(24px + env(safe-area-inset-bottom)); }
  main.with-card { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: 16px; align-items: start; }
  .card { max-width: 600px; }
  /* Still there, as its values and pop-ups are needed, but not to be seen. */
  .card.parked { position: absolute; width: 480px; max-width: 100vw; height: 0; overflow: hidden; visibility: hidden; }
  .stack, .side { display: grid; grid-template-columns: minmax(0, 1fr); gap: 16px; }
  .side > :empty, .stack > :empty { display: none; }
  .two { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 420px), 1fr)); gap: 16px; }

  .box { box-sizing: border-box; padding: 18px 20px; border-radius: 20px; background: var(--card-background-color); }
  .box > h2 { margin-bottom: 8px; }
  .buttons { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 10px; }
  .buttons button, .save button, .choice button, .box > a { font: inherit; display: inline-grid; place-items: center; min-height: 40px;
    padding: 0 16px; border: 0; border-radius: 20px; background: ${SOFT}; color: inherit; cursor: pointer; text-decoration: none; }
  .box > a { margin-top: 12px; }
  button.sure { box-shadow: inset 0 0 0 2px var(--error-color, #db4437); }
  .save .main { background: var(--bs-panel); color: var(--bs-on-panel); }
  button:disabled { opacity: 0.5; cursor: default; }
  @media (hover: hover) {
    .menu:hover, nav a:not([aria-current]):hover, .buttons button:hover, .box > a:hover, .panel-row:hover { background: ${PRESSED}; }
  }
  .menu:active, .buttons button:active, .box > a:active, .panel-row:active { background: ${PRESSED}; }
  :is(a, button, select, .plot):focus-visible { outline: 2px solid var(--primary-text-color); outline-offset: 2px; }
  nav a:focus-visible, .panel-row:focus-visible { outline-offset: -2px; }
  .note { padding: 0 4px; }
  .box > .note { padding: 8px 0 0; }

  dl > div { display: flex; justify-content: space-between; gap: 16px; padding: 9px 0; border-top: 1px solid var(--divider-color); }
  dl > div:first-child { border-top: 0; }
  .box > dl:last-child > div:last-child { padding-bottom: 0; }
  dt { color: var(--secondary-text-color); }
  dd { text-align: end; font-weight: 600; font-variant-numeric: tabular-nums; }

  /* Today */
  .verdict { display: flex; align-items: center; gap: 16px; }
  .verdict .icon { flex: none; width: 64px; height: 64px; }
  .verdict h2 { font-size: 20px; }
  /* Gold is light in every theme, so what stands on it is dark. */
  .verdict:not(.unsure) { background: linear-gradient(120deg, var(--bs-yield), color-mix(in srgb, var(--bs-ring) 70%, #fff)); color: #212121; }
  .unsure .icon { opacity: 0.6; }
  .look { padding: 10px 0; border-top: 1px solid var(--divider-color); }
  .box > h2 + .look { border-top: 0; padding-top: 0; }
  .look:last-child { padding-bottom: 0; }
  .look p { color: var(--secondary-text-color); }
  .state { display: inline-flex; align-items: baseline; gap: 8px; }
  .state i { flex: none; width: 9px; height: 9px; border-radius: 50%; box-sizing: border-box; border: 2px solid var(--secondary-text-color); }
  .state.yes i { border-color: var(--bs-moon); background: var(--bs-moon); }
  .state.no i { border-color: var(--bs-sun); background: var(--bs-sun); border-radius: 2px; }

  /* Panels */
  .bar-above { display: flex; flex-wrap: wrap; align-items: center; gap: 8px 16px; margin-bottom: 14px; }
  .choice { display: flex; flex-wrap: wrap; gap: 6px; }
  .choice button[aria-pressed='true'] { background: var(--bs-panel); color: var(--bs-on-panel); font-weight: 600; }
  .about { font-variant-numeric: tabular-nums; }
  .surfaces { columns: 2 340px; column-gap: 16px; }
  .surfaces .box { break-inside: avoid; margin-bottom: 16px; padding-inline: 12px; }
  .surfaces header { display: flex; justify-content: space-between; align-items: baseline; gap: 16px; padding: 0 8px 6px; }
  .total { font-weight: 600; font-variant-numeric: tabular-nums; white-space: nowrap; }
  .panel-row { display: grid; grid-template-columns: minmax(2.5em, max-content) minmax(40px, 1fr) 3.6em 3.4em; align-items: center; gap: 12px; width: 100%;
    min-height: 40px; padding: 0 8px; border: 0; border-radius: 10px; background: none; font: inherit; color: inherit; text-align: start;
    cursor: pointer; }
  .panel-row span:first-child { max-width: 11em; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .track { height: 8px; border-radius: 4px; background: var(--bs-rest); overflow: hidden; }
  .track.none { visibility: hidden; }
  .track s { display: block; height: 100%; border-radius: 4px; background: var(--bs-sun); }
  .number { text-align: end; font-variant-numeric: tabular-nums; white-space: nowrap; }
  .share { color: var(--secondary-text-color); }

  /* Charts */
  .chart { margin-top: 12px; }
  .legend { display: flex; flex-wrap: wrap; gap: 2px 18px; min-height: 1.45em; font-size: 14px; font-variant-numeric: tabular-nums; }
  .key i { display: inline-block; width: 12px; height: 10px; margin-inline-end: 7px; border-radius: 2px; background: var(--bs-sun); }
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
  .mark { position: absolute; top: 0; bottom: 0; background: ${PRESSED}; pointer-events: none; }
  .scale { position: absolute; left: 0; top: 2px; color: var(--secondary-text-color); font-size: 12px; pointer-events: none; }
  .ticks { position: relative; height: 18px; margin-top: 4px; color: var(--secondary-text-color); font-size: 12px; font-variant-numeric: tabular-nums; }
  .ticks span { position: absolute; white-space: nowrap; }
  .facts { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 210px), 1fr)); gap: 12px 24px; margin-top: 12px; }
  .facts > div { display: block; padding: 0; border: 0; }
  .facts dd { text-align: start; font-weight: 400; }
  .facts b { display: block; font-size: 22px; font-weight: 600; line-height: 1.3; }
  .facts span { white-space: pre-line; color: var(--secondary-text-color); }
  .facts + p { margin-top: 12px; }

  /* Shade */
  .keys { display: flex; flex-wrap: wrap; gap: 4px 20px; margin-top: 10px; font-size: 14px; }
  .keys span { display: inline-flex; align-items: center; gap: 8px; }
  .keys svg { width: 18px; height: 18px; }
  .maps { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(100%, 320px), 1fr)); gap: 16px; }
  .sky { display: block; width: 100%; margin-bottom: 8px; }
  .sky text { fill: var(--secondary-text-color); font-size: 9px; font-weight: 600; text-anchor: middle; }
  .ground { stroke: var(--divider-color); stroke-width: 1; }
  .unknown { fill: var(--secondary-text-color); opacity: 0.55; }
  .free { fill: color-mix(in srgb, var(--bs-moon) 20%, transparent); }
  .shade { fill: var(--bs-moon); }

  /* Arrange */
  /* What can be used is blue on this page, whatever the theme says. */
  .arrange { max-width: 760px; --primary-color: var(--bs-panel); }
  .save { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; margin: 12px 0 16px; }

  @media (max-width: 760px) {
    .top { padding-inline: 12px; flex-wrap: wrap; }
    .top nav { flex: 1; }
    .top select { order: 3; flex: 1 1 100%; max-width: none; }
    nav a { padding: 0 10px; font-size: 14px; }
    main { padding-inline: 12px; }
    main.with-card { grid-template-columns: minmax(0, 1fr); gap: 12px; }
    .card { max-width: none; }
    .box { padding: 16px; }
    .stack, .side, .two, .maps { gap: 12px; }
  }
`;
