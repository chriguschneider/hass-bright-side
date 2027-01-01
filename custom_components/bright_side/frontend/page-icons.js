// The icons of the page: the one of Bright Side in colour, as in
// docs/images/icon.svg, and single-coloured ones of Material Design Icons.

import { svg } from './picture.js';

const PATHS = {
  menu: 'M3,6H21V8H3V6M3,11H21V13H3V11M3,16H21V18H3V16Z',
  today: 'M7,10H12V15H7M19,19H5V8H19M19,3H18V1H16V3H8V1H6V3H5C3.89,3 3,3.9 3,5V19A2,2 0 0,0 5,21H19A2,2 0 0,0 21,19V5A2,2 0 0,0 19,3Z',
  panels: 'M3,11H11V3H3M3,21H11V13H3M13,21H21V13H13M13,3V11H21V3Z',
  forecast: 'M16,11.78L20.24,4.45L21.97,5.45L16.74,14.5L10.23,10.75L5.46,19H22V21H2V3H4V17.54L9.5,8L16,11.78Z',
  shade: 'M3,3H18V18H3V3M19,19H21V21H19V19M19,16H21V18H19V16M19,13H21V15H19V13M19,10H21V12H19V10M19,7H21V9H19V7M16,19H18V21H16V19M13,19H15V21H13V19M10,19H12V21H10V19M7,19H9V21H7V19Z',
  setup: 'M12,15.5A3.5,3.5 0 0,1 8.5,12A3.5,3.5 0 0,1 12,8.5A3.5,3.5 0 0,1 15.5,12A3.5,3.5 0 0,1 12,15.5M19.43,12.97C19.47,12.65 19.5,12.33 19.5,12C19.5,11.67 19.47,11.34 19.43,11L21.54,9.37C21.73,9.22 21.78,8.95 21.66,8.73L19.66,5.27C19.54,5.05 19.27,4.96 19.05,5.05L16.56,6.05C16.04,5.66 15.5,5.32 14.87,5.07L14.5,2.42C14.46,2.18 14.25,2 14,2H10C9.75,2 9.54,2.18 9.5,2.42L9.13,5.07C8.5,5.32 7.96,5.66 7.44,6.05L4.95,5.05C4.73,4.96 4.46,5.05 4.34,5.27L2.34,8.73C2.21,8.95 2.27,9.22 2.46,9.37L4.57,11C4.53,11.34 4.5,11.67 4.5,12C4.5,12.33 4.53,12.65 4.57,12.97L2.46,14.63C2.27,14.78 2.21,15.05 2.34,15.27L4.34,18.73C4.46,18.95 4.73,19.03 4.95,18.95L7.44,17.94C7.96,18.34 8.5,18.68 9.13,18.93L9.5,21.58C9.54,21.82 9.75,22 10,22H14C14.25,22 14.46,21.82 14.5,21.58L14.87,18.93C15.5,18.67 16.04,18.34 16.56,17.94L19.05,18.95C19.27,19.03 19.54,18.95 19.66,18.73L21.66,15.27C21.78,15.05 21.73,14.78 21.54,14.63L19.43,12.97Z',
  ok: 'M21,7L9,19L3.5,13.5L4.91,12.09L9,16.17L19.59,5.59L21,7Z',
  hint: 'M10,3H14V14H10V3M10,21V17H14V21H10Z',
  problem: 'M19,6.41L17.59,5L12,10.59L6.41,5L5,6.41L10.59,12L5,17.59L6.41,19L12,13.41L17.59,19L19,17.59L13.41,12L19,6.41Z',
  none: 'M19,13H5V11H19V13Z',
};

export const icon = (name) =>
  svg('svg', { viewBox: '0 0 24 24', 'aria-hidden': 'true' }, svg('path', { d: PATHS[name] }));

/**
 * How something is: a check in order, an exclamation mark for a hint, a cross
 * for a problem, a stroke where nothing can be said. Never the colour alone.
 */
export function mark(state) {
  const element = document.createElement('i');
  element.className = `mark ${state}`;
  element.setAttribute('aria-hidden', 'true');
  element.append(icon(state));
  return element;
}

/** The icon of Bright Side. */
export function logo() {
  const line = (d, stroke, width) =>
    svg('path', { d, stroke, fill: 'none', 'stroke-width': width, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' });
  return svg('svg', { class: 'logo', viewBox: '0 0 256 256', 'aria-hidden': 'true' },
    svg('rect', { width: 256, height: 256, rx: 56, fill: '#44739e' }),
    svg('circle', { cx: 62, cy: 68, r: 24, fill: '#ffd700' }),
    line('M62 33V31M27 68H25M37 43L35 41M87 43L89 41M37 93L35 95', '#ffd700', 10),
    svg('g', { transform: 'rotate(7 122 222)' },
      svg('path', { d: 'M66 142L122 94L178 142V210Q178 222 166 222H78Q66 222 66 210Z', fill: '#fff' }),
      line('M122 92L198 156', '#84d1fd', 19),
      line('M46 156L122 92', '#ff9800', 19),
      line('M88 158Q98 144 108 158M136 158Q146 144 156 158', '#44739e', 10),
      svg('circle', { cx: 134, cy: 188, r: 12, fill: '#44739e' })),
    line('M204 96V44Q210 60 224 64', '#fff', 11),
    svg('ellipse', { cx: 191, cy: 98, rx: 18, ry: 14, fill: '#fff' }));
}
