import { hexToHue, HUE_MAX, huePalette, normalHue } from './hue';

/**
 * Color themes each person can pick in Settings → Features. The theme only swaps Tally's accent colors
 * (buttons, links, switches, the Home net-worth card); the colors themselves live in globals.css under
 * `[data-theme=…]`. Teal is the original look and the default. The `fun` ones sit in a "More themes"
 * dropdown under the main four; Rainbow and Unicorn also paint buttons and the Home card in gradients.
 * Anyone can also slide along the color spectrum for a color of their own (`hue-<0..359>`, src/lib/hue.ts).
 * `tile` colors the app icon (browser tab, home screen) for people who turn on "Use for the app icon too".
 */
export const THEMES = [
  { key: 'teal', label: 'Teal', icon: null, fun: false, swatch: ['#14b8a6', '#0f766e'], tile: ['#0f766e'] },
  { key: 'purple', label: 'Purple', icon: null, fun: false, swatch: ['#a78bfa', '#7c3aed'], tile: ['#7c3aed'] },
  { key: 'gold', label: 'Yellow gold', icon: null, fun: false, swatch: ['#facc15', '#a16207'], tile: ['#a16207'] },
  { key: 'blue', label: 'Blue', icon: null, fun: false, swatch: ['#60a5fa', '#1d4ed8'], tile: ['#1d4ed8'] },
  { key: 'red', label: 'Red', icon: '🌶️', fun: true, swatch: ['#f87171', '#b91c1c'], tile: ['#b91c1c'] },
  { key: 'orange', label: 'Orange', icon: '🍊', fun: true, swatch: ['#fb923c', '#c2410c'], tile: ['#ea580c'] },
  { key: 'green', label: 'Green', icon: '🍀', fun: true, swatch: ['#4ade80', '#15803d'], tile: ['#15803d'] },
  {
    key: 'rainbow',
    label: 'Rainbow',
    icon: '🌈',
    fun: true,
    swatch: ['#ef4444', '#f97316', '#eab308', '#22c55e', '#3b82f6', '#8b5cf6'],
    tile: ['#ef4444', '#f97316', '#eab308', '#22c55e', '#3b82f6', '#8b5cf6'],
  },
  { key: 'unicorn', label: 'Unicorn', icon: '🦄', fun: true, swatch: ['#f9a8d4', '#c4b5fd', '#7dd3fc'], tile: ['#f472b6', '#c084fc', '#818cf8', '#38bdf8'] },
] as const;

export type Theme = (typeof THEMES)[number];

/** Where a color theme's app icons and manifest are drawn (see src/app/app-icons/theme). */
export const themeIconBase = (theme: string) => `/app-icons/theme/${theme}/`;

/** The app icon's tile colors for a theme (one color, or gradient stops), when "app icon too" is on. */
export const themeTile = (key: ThemeKey): readonly string[] => {
  const hue = themeHue(key);
  if (hue !== null) return [huePalette(hue).accent];
  return THEMES.find((t) => t.key === key)?.tile ?? THEMES[0].tile;
};

/** The CSS gradient for a theme's round swatch. */
export const swatchBackground = (t: Theme) =>
  t.swatch.length > 2 ? `conic-gradient(${[...t.swatch, t.swatch[0]].join(', ')})` : `linear-gradient(135deg, ${t.swatch.join(', ')})`;

/** A color picked on the spectrum slider: `hue-` and the hue, 0–359. */
export type HueThemeKey = `hue-${number}`;

export type ThemeKey = (typeof THEMES)[number]['key'] | HueThemeKey;

export const DEFAULT_THEME: ThemeKey = 'teal';

const KEYS = new Set<string>(THEMES.map((t) => t.key));
const HUE_KEY = /^hue-(\d{1,3})$/;

/** The theme key for a hue picked on the spectrum slider. */
export const hueThemeKey = (hue: number): HueThemeKey => `hue-${normalHue(hue)}`;

/** The hue of a slider-picked theme, or null for the named ones. */
export function themeHue(key: string): number | null {
  const m = HUE_KEY.exec(key);
  if (!m) return null;
  const hue = Number(m[1]);
  return hue <= HUE_MAX ? hue : null;
}

export const isThemeKey = (key: unknown): key is ThemeKey => typeof key === 'string' && (KEYS.has(key) || themeHue(key) !== null);

/** The name shown for a theme ("Your color" for one picked on the slider). */
export const themeLabel = (key: ThemeKey): string => (themeHue(key) !== null ? 'Your color' : (THEMES.find((t) => t.key === key)?.label ?? THEMES[0].label));

/**
 * What goes on the wrapper of every signed-in page: `data-theme`, plus, for a slider-picked color, its
 * colors as --hue-* variables (globals.css `[data-theme='custom']` uses them).
 */
export function themeAttributes(key: ThemeKey): { 'data-theme': string; style?: Record<string, string> } {
  const hue = themeHue(key);
  if (hue === null) return { 'data-theme': key };
  const p = huePalette(hue);
  return {
    'data-theme': 'custom',
    style: {
      '--hue-accent': p.accent,
      '--hue-accent-soft': p.accentSoft,
      '--hue-hero-from': p.heroFrom,
      '--hue-hero-via': p.heroVia,
      '--hue-hero-to': p.heroTo,
      '--hue-hero-glow': p.heroGlow,
      '--hue-dark-accent': p.darkAccent,
      '--hue-dark-accent-ink': p.darkAccentInk,
      '--hue-dark-accent-soft': p.darkAccentSoft,
    },
  };
}

/** A saved value as a theme; anything unknown (or nothing saved) is the default. */
export const themeOrDefault = (key: unknown): ThemeKey => (isThemeKey(key) ? key : DEFAULT_THEME);

/** Where the spectrum slider sits for a theme: a slider color's own hue, else the named theme's tile color. */
export const sliderHue = (key: ThemeKey): number => themeHue(key) ?? hexToHue(themeTile(key)[0]!);

/**
 * Settings → Color theme on screen (polish 2026-12-18): `chosen` is the saved (or being saved) theme,
 * `shown` what the page is painted with (a color still being slid, before it's saved, differs), and
 * `hue` where the slider sits. Before, choosing Teal after sliding left the slider on the slid color,
 * and choosing the same named theme again while a slid color was showing did nothing at all.
 */
export type ThemePicker = { chosen: ThemeKey; shown: ThemeKey; hue: number };

export const themePicker = (key: ThemeKey): ThemePicker => ({ chosen: key, shown: key, hue: sliderHue(key) });

/** Sliding: the page shows the slid color right away; nothing is chosen until the slider is let go. */
export const slideTheme = (state: ThemePicker, hue: number): ThemePicker => ({ ...state, shown: hueThemeKey(hue), hue: normalHue(hue) });

/**
 * Choosing a theme (a named one, or the slider let go): it replaces whatever is shown, the slider moves
 * to it, and `paint`/`save` say whether the page must be repainted and the choice saved.
 */
export function chooseTheme(state: ThemePicker, key: ThemeKey): { next: ThemePicker; paint: boolean; save: boolean } {
  return { next: themePicker(key), paint: state.shown !== key, save: state.chosen !== key };
}
