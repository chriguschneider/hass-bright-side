// The colours of Bright Side: those of its icon. Blue is a panel and
// everything that rests, gold and orange are the sun and what it gives.
//
// Every one is a CSS custom property a theme can set. The names that begin
// with `--bs-` are for the card itself.

export const COLORS = `
    --bs-panel: var(--bright-side-panel-color, #44739e);
    --bs-on-panel: var(--bright-side-panel-text-color, #fff);
    --bs-yield: var(--bright-side-yield-color, #ffd700);
    --bs-disc: var(--bright-side-sun-color, #ffd700);
    --bs-ring: var(--bright-side-sun-ring-color, #ff9800);
    --bs-sun: var(--bright-side-light-color, #ff9800);
    --bs-moon: var(--bright-side-moon-color, var(--bs-panel));
    --bs-accent: var(--bs-panel);
    --bs-rest: color-mix(in srgb, var(--bs-panel) 28%, transparent);
    --bs-block: color-mix(in srgb, var(--bs-panel) 20%, transparent);
    --bs-hover: color-mix(in srgb, var(--bs-panel) 84%, #000);
    --bs-press: color-mix(in srgb, var(--bs-panel) 68%, #000);`;

/** What differs on a dark background. */
export const DARK_COLORS = `
    --bs-sun: var(--bright-side-light-color, #ffb300);
    --bs-moon: var(--bright-side-moon-color, #84d1fd);
    --bs-accent: var(--bright-side-panel-color, #84d1fd);`;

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
