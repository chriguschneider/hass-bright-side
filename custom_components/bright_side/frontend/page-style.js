// The looks of the page. Surfaces and texts come from the theme of Home
// Assistant, the colours from colors.js, as on the card.
//
// The steps are those all pages of this family share: text of 13, 15 and
// 18 px, spaces of 4, 8, 16 and 24 px, corners of 16 px for a box and 8 px for
// a part of it, and round for what is pressed, at least 44 px high.

import { CHART_STYLE } from './chart.js';
import { COLORS, DARK_COLORS, PAGE_COLORS, PAGE_DARK_COLORS } from './colors.js';
import { LOOK } from './look.js';
import { BARS_STYLE } from './page-bars.js';
import { PERIOD_STYLE } from './page-calendar.js';

// What the phone covers (notch, bar at the bottom). Home Assistant 2026.8 and
// newer keeps it free around a page, as a padding of the element the page is in;
// the page must not add it again. Older ones do not, and the page is `bare`.
const covered = (side) => `var(--safe-area-inset-${side}, env(safe-area-inset-${side}, 0px))`;
const SIDES = 'max(var(--bs-side), (100% - 1240px) / 2, var(--bs-own-left))';
const SIDES_END = 'max(var(--bs-side), (100% - 1240px) / 2, var(--bs-own-right))';
const UNKNOWN = 'repeating-linear-gradient(135deg, var(--bs-soft-strong) 0 2px, transparent 2px 7px)';

export const PAGE_STYLE = `
  /* --bs-own-*: the edges the page keeps free itself. --bs-edge-*: those kept free
     around it. The document scrolls, so what sticks has to stay clear of them. */
  :host { display: flex; flex-direction: column; box-sizing: border-box; --bs-screen: 100vh;
    --bs-own-top: 0px; --bs-own-bottom: 0px; --bs-own-left: 0px; --bs-own-right: 0px;
    --bs-edge-top: var(--safe-area-inset-top, 0px); --bs-edge-bottom: var(--safe-area-inset-bottom, 0px);
    min-height: calc(var(--bs-screen) - var(--bs-edge-top) - var(--bs-edge-bottom)); scroll-margin-top: var(--bs-edge-top);
    background: var(--primary-background-color); color: var(--primary-text-color);
    font-family: var(--ha-font-family-body, Roboto, system-ui, sans-serif); font-size: 15px; line-height: 1.4;
    -webkit-tap-highlight-color: transparent;${COLORS}${PAGE_COLORS}
    --bs-below: var(--bs-edge-bottom); --bs-side: 16px; --bs-gap: 16px; }
  /* A second height with var() in it would not fall back. */
  @supports (height: 100dvh) { :host { --bs-screen: 100dvh; } }
  :host(.bare) { --bs-edge-top: 0px; --bs-edge-bottom: 0px; --bs-own-top: ${covered('top')}; --bs-own-bottom: ${covered('bottom')};
    --bs-own-left: ${covered('left')}; --bs-own-right: ${covered('right')}; }
  :host(.dark) {${DARK_COLORS}${PAGE_DARK_COLORS} color-scheme: dark; }
  :host(.small) { --bs-gap: 12px; --bs-side: 12px; }
  :host(.below) { --bs-below: calc(65px + ${covered('bottom')}); }
  ${LOOK}
  ${CHART_STYLE}
  ${BARS_STYLE}
  ${PERIOD_STYLE}
  [hidden] { display: none !important; }
  h1, h2, h3, p, dl, dd { margin: 0; }
  h1, h2 { font-size: 18px; font-weight: 600; line-height: 1.3; overflow-wrap: anywhere; outline: none; }
  strong { font-weight: 600; }
  small, .small { font-size: 13px; }
  .muted, small { color: var(--secondary-text-color); }

  /* Around the tabs */
  header { position: sticky; top: var(--bs-edge-top); box-shadow: 0 calc(-1 * var(--bs-edge-top)) var(--primary-background-color); z-index: 2; display: flex; flex-wrap: wrap; align-items: center; gap: 8px 16px;
    padding: calc(8px + var(--bs-own-top)) ${SIDES_END} 8px ${SIDES}; background: var(--primary-background-color); }
  .menu { flex: none; display: grid; place-items: center; width: 44px; height: 44px; margin: 0 -8px; padding: 0; border: 0;
    border-radius: 50%; background: none; color: inherit; cursor: pointer; }
  .menu .symbol { width: 24px; height: 24px; }
  .name { display: flex; align-items: center; gap: 8px; min-height: 44px; white-space: nowrap; }
  .name .logo { flex: none; width: 34px; height: 34px; }
  .tabs { display: flex; gap: 2px; padding: 4px; border-radius: 26px; background: var(--bs-soft); }
  .tabs a { display: flex; align-items: center; gap: 8px; box-sizing: border-box; min-height: 44px; padding: 0 14px; border-radius: 22px;
    color: inherit; text-decoration: none; white-space: nowrap; }
  .tabs a[aria-selected='true'] { background: var(--bs-act); color: var(--bs-on-act); font-weight: 600; }
  :host(.tight) .tabs .symbol { display: none; }
  .count { display: inline-grid; place-items: center; box-sizing: border-box; min-width: 18px; height: 18px; padding: 0 5px; border-radius: 9px;
    background: var(--bs-notice); color: #212121; font-size: 12px; font-weight: 600; line-height: 1; }
  select { font: inherit; color: inherit; min-height: 44px; min-width: 0; max-width: 260px; padding: 0 12px; border-radius: 8px;
    border: 1px solid var(--bs-field); background: var(--card-background-color); }
  header select { margin-inline-start: auto; }
  /* The shadow colours the edge of the phone below the bar. */
  :host(.below) .tabs { position: sticky; bottom: var(--bs-edge-bottom); z-index: 2; justify-content: center; gap: 0; margin-top: auto;
    padding: 4px var(--bs-own-right) calc(4px + var(--bs-own-bottom)) var(--bs-own-left); border-top: 1px solid var(--divider-color);
    border-radius: 0; background: var(--card-background-color); box-shadow: 0 var(--bs-edge-bottom) var(--card-background-color); }
  :host(.below) .tabs a { position: relative; flex: 1 1 0; min-width: 0; max-width: 168px; min-height: 56px; display: grid; align-content: center;
    justify-items: center; gap: 2px; padding: 0; border-radius: 16px; color: var(--secondary-text-color); font-size: 12px; line-height: 1.2; }
  :host(.below) .tabs .symbol { box-sizing: content-box; width: 22px; height: 22px; padding: 4px 15px; border-radius: 15px; }
  :host(.below) .tabs a[aria-selected='true'] { background: none; color: var(--bs-act-text); }
  :host(.below) .tabs a[aria-selected='true'] .symbol { background: color-mix(in srgb, var(--bs-act-text) 16%, transparent); }
  :host(.below) .tabs .count { position: absolute; top: 2px; left: calc(50% + 6px); }

  .update:not(:empty) { padding: 8px ${SIDES_END} 0 ${SIDES}; }
  .update .status { flex-wrap: wrap; }
  .update p { flex: 1 1 200px; }
  .update .buttons { margin: 0; }
  main { box-sizing: border-box; width: 100%; padding: 8px ${SIDES_END} 24px ${SIDES}; }
  /* The house on the right beside all the rest, half as wide again; on a phone it comes before the numbers. */
  main.with-card { display: grid; grid-template-columns: minmax(0, 2fr) minmax(0, 3fr); grid-template-rows: auto auto 1fr; gap: var(--bs-gap);
    align-items: start; }
  .with-card :is(.before, .content) { display: contents; }
  .with-card .status { grid-column: 1 / -1; }
  .with-card .card { grid-column: 2; grid-row: 2 / span 2; }
  .with-card :is(.needs, .side) { grid-column: 1; min-width: 0; }
  /* Without a status all begins in the first row. */
  main.with-card:has(.status[hidden]) { grid-template-rows: auto 1fr; }
  .with-card:has(.status[hidden]) .card { grid-row: 1 / span 2; }
  :host(.small) main.with-card { grid-template-columns: minmax(0, 1fr); grid-template-rows: none; }
  :host(.small) .with-card :is(.card, .needs, .side) { grid-column: 1; grid-row: auto; }
  .card { --bs-corner: 16px; --bs-edge: 1px solid var(--divider-color); min-width: 0; }
  /* Still there, as its values and pop-ups are needed, but not to be seen. */
  .card.parked { position: absolute; width: 480px; max-width: 100vw; height: 0; overflow: hidden; visibility: hidden; }
  .stack, .side, .needs { display: grid; grid-template-columns: minmax(0, 1fr); gap: var(--bs-gap); }
  :is(.side, .stack, .needs) > :empty { display: none; }
  .two { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 420px), 1fr)); gap: var(--bs-gap); }

  .box { box-sizing: border-box; min-width: 0; padding: 16px; border: 1px solid var(--divider-color); border-radius: 16px;
    background: var(--card-background-color); }
  .box > h2, .top { margin-bottom: 8px; }
  .top { display: flex; align-items: baseline; gap: 8px 16px; }
  .top h2 { flex: 1; min-width: 0; }
  .value { font-weight: 600; font-variant-numeric: tabular-nums; white-space: nowrap; }
  .box > .button { margin-top: 16px; }
  .box > .failure:not(:last-child) { margin-bottom: 16px; }
  @media (hover: hover) {
    .menu:hover, .tabs a:not([aria-selected='true']):hover, .panel-row:hover, :is(a, button).row:hover { background: var(--bs-soft); }
    :host(.below) .tabs a:hover { background: none; }
  }
  .menu:active, .panel-row:active, :is(a, button).row:active { background: var(--bs-soft-strong); }
  .tabs a:focus-visible, .panel-row:focus-visible, :is(a, button).row:focus-visible { outline-offset: -2px; }
  /* Not under the header, nor under the tabs at the bottom. */
  main :is(a, button, select, .plot, .area, .note, .panel-box) { scroll-margin: calc(72px + ${covered('top')}) 0 calc(8px + var(--bs-below)); }
  .needs > .note { padding: 0 4px; }

  /* Mark, two lines, and a value, a button or an arrow */
  .row { display: flex; align-items: center; gap: 12px; box-sizing: border-box; width: 100%; min-height: 44px; padding: 8px 0;
    border-top: 1px solid var(--divider-color); color: inherit; text-decoration: none; }
  .row:first-child, h2 + .row { border-top: 0; }
  .text { flex: 1; min-width: 0; overflow-wrap: anywhere; }
  .text :is(strong, small) { display: block; }
  .row > .symbol:last-child { color: var(--secondary-text-color); }
  .round { flex: none; display: grid; place-items: center; width: 36px; height: 36px; border-radius: 50%; background: var(--bs-soft); }

  /* How something is */
  .status { display: flex; align-items: center; gap: 16px; min-width: 0; padding: 16px; border-radius: 16px; background: var(--bs-soft); }
  .status.ok { background: var(--bs-ok-soft); }
  .status.notice { background: var(--bs-notice-soft); }
  .status.problem { background: var(--bs-problem-soft); }
  .status i.mark { width: 38px; height: 38px; }
  .status i.mark .symbol { width: 22px; height: 22px; }
  .state { display: inline-flex; align-items: center; gap: 8px; }

  /* Nothing to show */
  .empty { display: grid; justify-items: center; gap: 16px; padding: 48px 24px; text-align: center; }
  .empty .logo { width: 72px; height: 72px; }
  .empty p { max-width: 480px; }
  .empty > .button { margin: 0; }
  .empty > .buttons { justify-content: center; margin: 0; }

  dl > div { display: flex; justify-content: space-between; gap: 16px; padding: 8px 0; border-top: 1px solid var(--divider-color); }
  dl > div:first-child { border-top: 0; }
  .box > dl:last-child > div:last-child { padding-bottom: 0; }
  dd { text-align: end; font-weight: 600; font-variant-numeric: tabular-nums; }
  .muted + dl { margin-top: 8px; }
  .day-chart + dl { margin-top: 12px; border-top: 1px solid var(--divider-color); }

  /* Forecast: the period beside how good the forecast was, below it on a phone. */
  .forecast { display: flex; flex-wrap: wrap; align-items: flex-start; gap: var(--bs-gap); }
  .forecast > .of-period { flex: 2 1 440px; min-width: 0; display: grid; grid-template-columns: minmax(0, 1fr); gap: var(--bs-gap); }
  .forecast > .accuracy { flex: 1 1 280px; min-width: 0; }
  .forecast > .accuracy:empty { display: none; }
  .notes { gap: 4px; padding: 0 4px; }
  .accuracy .stat { margin: 8px 0; }
  .accuracy dt small { display: block; white-space: pre-line; }

  /* The number of a day, or of the picked hour, and the sentence below it */
  .stat { font-variant-numeric: tabular-nums; }
  .stat .number { display: block; text-align: start; font-size: 32px; font-weight: 600; line-height: 1.1; }
  .stat .say { display: block; min-height: 1.4em; font-size: 13px; color: var(--secondary-text-color); }
  /* A picked hour says more: its room is kept, so that the chart stays where it is. */
  :host(.small) .stat .say { min-height: 2.8em; }

  /* Beside states, never instead of them */
  .quip { color: var(--secondary-text-color); font-weight: 400; white-space: nowrap; }

  /* Today */
  .look { flex-wrap: wrap; }
  .look .text { flex: 1 1 200px; }
  .look .buttons { margin: 0; }
  :host(.small) .look { align-items: flex-start; padding: 12px 8px; }
  :host(.small) .look .text { flex-basis: calc(100% - 32px); }
  :host(.small) .look .buttons { padding-inline-start: 32px; }
  .later { margin-top: 8px; }
  /* The row of the panel that is lit: tinted, and framed for who sees no tint. */
  .look { margin-inline: -8px; padding-inline: 8px; width: calc(100% + 16px); }
  .look.spot { background: var(--bs-soft); box-shadow: inset 0 0 0 2px var(--bs-notice); border-radius: 8px; }
  @media (hover: none) { .look { cursor: pointer; } }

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
  .flow + .row { margin-top: 8px; }
  .left { cursor: auto; }

  /* Tiles: boxes that lead on, three in a row where there is room. */
  .tiles { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(100%, 300px), 1fr)); gap: var(--bs-gap); min-width: 0; }
  .with-card .today { display: contents; }
  .with-card .tiles { grid-column: 1 / -1; }
  .today { display: grid; grid-template-columns: minmax(0, 1fr); gap: var(--bs-gap); }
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
  a.tile:focus-visible { outline: 2px solid var(--bs-act-text); outline-offset: 2px; }

  /* Panels */
  .bar-above { display: flex; flex-wrap: wrap; align-items: center; gap: 8px 16px; }
  .choice { display: inline-flex; max-width: 100%; box-sizing: border-box; gap: 2px; padding: 4px; border-radius: 22px; background: var(--bs-soft); }
  .choice button { position: relative; font: inherit; color: inherit; min-height: 36px; min-width: 36px; padding: 0 14px; border: 0; border-radius: 18px;
    background: none; white-space: nowrap; cursor: pointer; }
  .choice button::after { content: ''; position: absolute; inset: -4px 0; }
  .choice button[aria-checked='true'] { background: var(--bs-act); color: var(--bs-on-act); font-weight: 600; }
  :host(.small) .choice { display: flex; width: 100%; }
  :host(.small) .choice button { flex: 1 1 auto; padding: 0 4px; }
  /* The view and the period on one line where there is room. */
  .bar-above .period { flex: 1 1 500px; min-width: 0; }
  :host(.small) .bar-above { gap: 4px; }
  :host(.small) .bar-above .period { flex-basis: 100%; gap: 4px; }
  .course .stat { margin-bottom: 4px; }
  .panel-row:has(.few) { row-gap: 0; align-content: center; padding-block: 4px; }
  .panel-row .few { grid-column: 1 / -1; }
  .surfaces { columns: 2 340px; column-gap: var(--bs-gap); margin-bottom: calc(-1 * var(--bs-gap)); }
  .surfaces .box { break-inside: avoid; margin-bottom: var(--bs-gap); padding-inline: 8px; }
  .surfaces .top { padding: 0 8px; }
  .panel-row { display: grid; grid-template-columns: minmax(2.5em, max-content) minmax(40px, 1fr) 4.8em 3.2em 20px; align-items: center; gap: 8px; width: 100%;
    min-height: 44px; padding: 0 4px 0 8px; border: 0; border-radius: 8px; background: none; font: inherit; color: inherit; text-align: start;
    cursor: pointer; }
  /* A mark beside a name does not move the bar: lengths are compared. */
  .box:has(.label .mark) .panel-row { grid-template-columns: minmax(3.5em, max-content) minmax(40px, 1fr) 4.8em 3.2em 20px; }
  /* Every pixel of a phone counts for a house of many panels. */
  :host(.small) .drawing { padding-inline: 8px; }
  :host(.small) .drawing h2 { padding-inline: 8px; }
  .panel-row > .symbol { color: var(--secondary-text-color); }
  .label { display: flex; align-items: center; gap: 8px; max-width: 11em; }
  .label span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  /* Only those of the list: the house has tracks of its own. */
  .panel-row .track { height: 8px; border-radius: 4px; background: var(--bs-soft); overflow: hidden; }
  .panel-row .track.none { visibility: hidden; }
  .panel-row .track.unknown { background: ${UNKNOWN}; }
  .panel-row .track s { display: block; height: 100%; border-radius: 4px; background: var(--bs-sun); }
  .number { text-align: end; font-variant-numeric: tabular-nums; white-space: nowrap; }
  .share { color: var(--secondary-text-color); }

  /* Forecast */

  /* Shade, and the box of one panel */
  .beside { display: grid; grid-template-columns: minmax(0, 2fr) minmax(0, 1fr); gap: var(--bs-gap); align-items: start; }
  .beside:has(> [hidden]) { grid-template-columns: minmax(0, 1fr); }
  :host(.tight) .beside, :host(.small) .beside { grid-template-columns: minmax(0, 1fr); }
  .panel-box h3 { margin: 16px 0 8px; font-size: 15px; font-weight: 600; }
  .panel-box .status { margin-bottom: 8px; }
  .status.small-status { gap: 12px; padding: 12px; border-radius: 8px; }
  .status.small-status i.mark { width: 28px; height: 28px; }
  .status.small-status i.mark .symbol { width: 18px; height: 18px; }
  .status.small-status :is(strong, small) { display: block; }
  .status.small-status .quip { display: block; }
  .panel-box :is(h2, h3, .status) { scroll-margin: calc(72px + ${covered('top')}) 0 calc(8px + var(--bs-below)); }
  .unseen { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
  .keys { display: flex; flex-wrap: wrap; gap: 4px 16px; margin: 0 0 8px; font-size: 13px; }
  .keys span { display: inline-flex; align-items: center; gap: 8px; }
  .keys svg { width: 18px; height: 18px; }
  .sky { display: block; width: 100%; max-width: 480px; margin-bottom: 8px; }
  /* Drawn a little larger than it is here: 12 px on the screen. */
  .sky text { fill: var(--secondary-text-color); font-size: 9.5px; text-anchor: middle; }
  .ground { stroke: var(--divider-color); stroke-width: 1; }
  path.nobody { fill: none; stroke: var(--secondary-text-color); stroke-width: 0.9; opacity: 0.45; }
  .free { fill: color-mix(in srgb, var(--bs-moon) 20%, transparent); }
  .shade { fill: var(--bs-moon); }

  /* Setup */
  .setup { display: grid; grid-template-columns: minmax(0, 2fr) minmax(0, 1fr); gap: var(--bs-gap); align-items: start; }
  :host(.small) .setup { grid-template-columns: minmax(0, 1fr); }
  .areas { padding-block: 8px; }
  .areas .row { min-height: 60px; }
  .switch { flex: none; position: relative; box-sizing: border-box; width: 44px; height: 26px; padding: 0; border: 2px solid var(--bs-field); border-radius: 13px;
    background: none; cursor: pointer; }
  .switch::before { content: ''; position: absolute; top: 50%; left: 4px; width: 14px; height: 14px; border-radius: 50%; background: var(--bs-field);
    transform: translateY(-50%); transition: left 0.15s; }
  .switch::after { content: ''; position: absolute; inset: -11px -2px; }
  .switch[aria-checked='true'] { border-color: var(--bs-act); background: var(--bs-act); }
  .switch[aria-checked='true']::before { left: 20px; width: 18px; height: 18px; background: var(--bs-on-act); }
  .switch[aria-disabled='true'] { opacity: 0.45; }
  .joke { flex: none; width: 36px; height: 36px; fill: none; stroke: currentColor; stroke-width: 1.6; stroke-linecap: round; stroke-linejoin: round; overflow: visible; }
  .joke .censored { stroke-width: 2.8; stroke-linecap: butt; stroke-dasharray: 11; stroke-dashoffset: 11; transition: stroke-dashoffset 0.35s; }
  .joke :is(.grin, .straight) { transition: opacity 0.2s; }
  .joke .straight, .joke[data-state="locked"] .grin { opacity: 0; }
  .joke[data-state="locked"] .straight { opacity: 1; }
  .joke[data-state="locked"] .censored { stroke-dashoffset: 0; }
  .joke[data-state="laughing"] { animation: laugh 0.11s 7 alternate; }
  @keyframes laugh { from { transform: rotate(-7deg); } to { transform: rotate(7deg) translateY(-2px); } }
  @media (prefers-reduced-motion: reduce) { .joke, .joke * { animation: none !important; transition: none !important; } }
  .area-head { display: flex; align-items: center; gap: 8px; margin: 0 0 8px -12px; }
  .area-head + h2 { margin-bottom: 8px; }

  /* Step by step */
  .ways { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 8px 16px; }
  :host(.small) .ways .choice { flex: 1 1 100%; }
  .steps { display: flex; margin: 0; padding: 0; list-style: none; }
  .steps li { flex: 1; min-width: 0; position: relative; }
  .steps li + li::before { content: ''; position: absolute; top: 21px; right: calc(50% + 20px); left: calc(-50% + 20px); height: 2px; background: var(--bs-soft-strong); }
  .steps li:is(.done, .left-out, [aria-current='step'])::before { background: var(--bs-act-text); }
  .steps li > * { display: grid; justify-items: center; align-content: start; gap: 2px; width: 100%; min-height: 44px; padding: 6px 2px 0;
    color: var(--secondary-text-color); font-size: 13px; line-height: 1.3; text-align: center; text-decoration: none; overflow-wrap: anywhere; }
  .steps a:focus-visible { outline-offset: -2px; }
  .steps i { display: grid; place-items: center; width: 32px; height: 32px; border-radius: 50%; background: var(--bs-soft); font-style: normal;
    font-size: 15px; font-weight: 600; font-variant-numeric: tabular-nums; }
  .steps i .symbol { width: 20px; height: 20px; }
  .steps .done i { background: var(--bs-ok-soft); color: var(--primary-text-color); }
  .steps .left-out i { box-sizing: border-box; border: 2px dashed var(--secondary-text-color); background: none; }
  .steps [aria-current='step'] > * { color: inherit; font-weight: 600; }
  .steps [aria-current='step'] i { border: 0; background: var(--bs-act); color: var(--bs-on-act); }
  .steps b { font-weight: 400; }
  .steps [aria-current='step'] b { font-weight: 600; }
  /* Only the numbers on a phone; the names are still read aloud. */
  :host(.small) .steps b { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); }
  .wizard h2 + p { margin-top: 4px; }
  .wizard ul { margin: 0; padding-inline-start: 20px; }
  .wizard li + li { margin-top: 4px; }
  .wizard .steps li + li { margin-top: 0; }
  .wizard .row > .button { flex: none; }
  .status .text h2 { font-size: 18px; }
  .buttons a.button { text-decoration: none; }
  .arrange > .muted { margin-bottom: 16px; }
  /* Within reach wherever in the editor something was changed. */
  .save { position: sticky; bottom: var(--bs-below); z-index: 1; display: flex; flex-wrap: wrap; align-items: center; gap: 8px; margin: 16px -16px -16px;
    padding: 8px 16px; border-top: 1px solid var(--divider-color); border-radius: 0 0 16px 16px; background: var(--card-background-color); }
  .save.nothing { display: none; }
  .save .note { flex: 1 1 auto; min-height: 44px; outline: none; }
  :host(.small) .save .note { min-height: 0; }

  /* Weather */
  .facades { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 260px), 1fr)); gap: var(--bs-gap); }
  .tag { display: inline-block; padding: 0 8px; border-radius: 8px; background: var(--bs-soft); font-size: 13px; font-weight: 400; white-space: nowrap; }
  .tag.on { background: var(--bs-notice-soft); font-weight: 600; }
  .facade .sentence { margin: 8px 0 0; }
  :host .facade .stat .say { min-height: 0; }
  .facade .bars .limit span:empty { display: none; }
  .setting { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 16px; padding: 8px 0; border-top: 1px solid var(--divider-color); }
  .setting .text { flex: 1 1 200px; }
  .setting .control { display: flex; flex: 1 1 240px; align-items: center; justify-content: flex-end; gap: 12px; min-width: 0; }
  .setting input { flex: 1; min-width: 0; height: 44px; margin: 0; accent-color: var(--bs-act-text); cursor: pointer; }
  .setting .value { min-width: 5.5em; text-align: end; }
  .thresholds > p { margin-bottom: 8px; }
  .thresholds > .moves { margin: 8px 0 0; overflow-wrap: anywhere; }

  .box > .small + .row { margin-top: 12px; }
  /* Weather source and station; a setting is the same row as on Weather */
  .inputs > div { display: grid; grid-template-columns: minmax(0, 1fr); gap: 12px; }
  .inputs > div:empty, .inputs div:empty { display: none; }
  .setting select { flex: 0 1 300px; max-width: 100%; }
  :host(.small) .setting :is(select, .choice) { flex: 1 1 100%; }
  .inputs .answer { margin-top: 0; }
  .pick .answer:not(:empty) { margin: 4px 0 8px; }
  .wrong select { border: 2px solid var(--bs-problem); padding: 0 11px; }

  /* Roofs, panels and facades */
  button.row { padding-inline: 0; border-width: 1px 0 0; border-radius: 0; background: none; font: inherit; text-align: start; cursor: pointer; }
  .settings > div:not(:first-child, :empty) .row { border-top: 1px solid var(--divider-color); }
  .settings .answer:not(:empty) { margin: 0 0 12px; }
  .stack > .answer:empty { display: none; }
  .things > p { padding: 8px 0; }
  .box > .button.plain { margin: 8px 0 0 -12px; }
  fieldset { min-width: 0; margin: 0; padding: 0; border: 0; }
  legend { padding: 0; font-weight: 600; }
  .plane-sensors { display: grid; grid-template-columns: minmax(0, 1fr); gap: 12px; }
  .plane-sensors p:empty { display: none; }
  .plane-sensors input[type='search'] { font: inherit; color: inherit; box-sizing: border-box; width: 100%; min-height: 44px; margin-top: 8px; padding: 0 12px;
    border: 1px solid var(--bs-field); border-radius: 8px; background: var(--card-background-color); }
  /* Few enough lines that what comes below is in sight. */
  .sensors { max-height: 320px; margin: 8px 0; overflow-y: auto; }
  .sensors .row { cursor: pointer; }
  .sensors .row[hidden] { display: none; }
  .sensors input { flex: none; width: 20px; height: 20px; margin: 0 0 0 4px; accent-color: var(--bs-act); }
  dialog.question .setting select { flex: 1 1 100%; }
  dialog.question p.muted { color: var(--secondary-text-color); }
  .replaces .setting { margin-top: 8px; }

  .status.small { padding: 12px; gap: 12px; border-radius: 8px; }
  .status.small i.mark { width: 20px; height: 20px; }
  .status.small i.mark .symbol { width: 14px; height: 14px; }

  /* History */
  .history { display: grid; gap: 12px; }
  .history > :empty { display: none; }
  .history .buttons { margin: 0; }
  .history .there { font-weight: 600; }
  .stack .older { justify-self: start; }
  dialog.question p { overflow-wrap: anywhere; }

  /* Energy: where it comes from beside what was used, the battery beside the prices, money below. */
  .energy-boxes { display: flex; flex-wrap: wrap; align-items: flex-start; gap: var(--bs-gap); }
  .energy-boxes > .box { flex: 1 1 100%; min-width: 0; }
  .energy-boxes > :is(.energy-share, .energy-battery) { flex: 2 1 600px; }
  .energy-boxes > :is(.energy-consumption, .energy-prices) { flex: 1 1 280px; }
  .course dl { margin-top: 8px; }
  .course dd .quip { display: block; }
  .course .stat .quip { display: block; font-size: 13px; }
  .course .stat:has(.quip:not([hidden])) .say { min-height: 0; }
  .course dl > div { flex-wrap: wrap; gap: 0 16px; }
  .course dd { margin-inline-start: auto; }
  .note-line { margin-top: 8px; }
  .energy-hint a { color: var(--bs-act-text); }

  /* A phone held sideways has no height to give away. */
  @media (max-height: 480px) { header { position: static; } }
`;
