// The colours of Bright Side. Blue is a panel and everything that rests,
// orange is what the sun gives, and yellow is the sun itself and nothing else.
// The rest is the same in all extensions of this family
// (https://github.com/chriguschneider/repo-standard, docs/home-assistant-design).
//
// Every one is a CSS custom property. Those a theme can set are in the README;
// the names that begin with `--bs-` are for the card itself.

export const COLORS = `
    --bs-panel: var(--bright-side-panel-color, #44739e);
    --bs-on-panel: var(--bright-side-panel-text-color, #fff);
    --bs-yield: var(--bright-side-yield-color, #ff9800);
    --bs-battery: var(--bright-side-battery-color, #44739e);
    --bs-grid: var(--bright-side-grid-color, #90a0ab);
    --bs-disc: var(--bright-side-sun-color, #ffd700);
    --bs-ring: var(--bright-side-sun-ring-color, #ff9800);
    --bs-sun: var(--bright-side-light-color, #ff9800);
    --bs-moon: var(--bright-side-moon-color, var(--bs-panel));
    --bs-rest: color-mix(in srgb, var(--bs-panel) 28%, transparent);
    --bs-block: color-mix(in srgb, var(--bs-panel) 20%, transparent);
    --bs-shaded: color-mix(in srgb, var(--bs-panel) 52%, #000);
    --bs-hover: color-mix(in srgb, var(--bs-panel) 84%, #000);
    --bs-press: color-mix(in srgb, var(--bs-panel) 68%, #000);
    --bs-act: var(--primary-color);
    --bs-on-act: var(--bs-page-on-act, var(--text-primary-color, #fff));
    --bs-act-text: var(--bs-page-act-text, var(--primary-color));
    --bs-soft: rgba(0, 0, 0, 0.065);
    --bs-soft-strong: rgba(0, 0, 0, 0.13);
    --bs-field: rgba(0, 0, 0, 0.5);
    --bs-ok: #44739e;
    --bs-ok-soft: rgba(132, 209, 253, 0.27);
    --bs-notice: #ff9800;
    --bs-notice-soft: rgba(255, 152, 0, 0.2);
    --bs-problem: #db4437;
    --bs-problem-soft: rgba(219, 68, 55, 0.17);
    --bs-danger: #c62828;
    --bs-now: #db4437;`;

/** What differs on a dark background. */
export const DARK_COLORS = `
    --bs-moon: var(--bright-side-moon-color, #84d1fd);
    --bs-shaded: color-mix(in srgb, var(--bs-panel) 60%, #000);
    --bs-soft: rgba(255, 255, 255, 0.1);
    --bs-soft-strong: rgba(255, 255, 255, 0.2);
    --bs-field: rgba(255, 255, 255, 0.5);`;

/**
 * On the page what can be pressed is blue, whatever the theme says; on a
 * dashboard it has the colour of the cards beside it. A card inside of the page
 * inherits this without knowing about it.
 */
export const PAGE_COLORS = `
    --primary-color: var(--ha-family-accent, #44739e);
    --bs-page-on-act: #fff;
    --bs-page-act-text: var(--ha-family-accent-text, #44739e);`;
export const PAGE_DARK_COLORS = `
    --bs-page-act-text: var(--ha-family-accent-text, #84d1fd);`;

/**
 * Whether a computed background colour is a dark one; `otherwise` when it
 * says nothing (transparent, or a picture).
 */
export function isDark(background, otherwise = false) {
  const numbers = (background ?? '').match(/-?[\d.]+(?:e-?\d+)?/g)?.map(Number) ?? [];
  const srgb = /^color\(srgb /.test(background);
  if (!(srgb || /^rgb/.test(background)) || numbers.length < 3 || (numbers[3] ?? 1) < 0.5) return Boolean(otherwise);
  const [r, g, b] = numbers.map((n) => (srgb ? n * 255 : n));
  return 0.299 * r + 0.587 * g + 0.114 * b < 128;
}
