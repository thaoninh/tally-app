/**
 * Color themes each person can pick in Settings → Features. The theme only swaps Tally's accent colors
 * (buttons, links, switches, the Home net-worth card); the colors themselves live in globals.css under
 * `[data-theme=…]`. Teal is the original look and the default. The `fun` ones sit in a "More themes"
 * dropdown under the main four; Rainbow and Unicorn also paint buttons and the Home card in gradients.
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
export const themeTile = (key: ThemeKey): readonly string[] => THEMES.find((t) => t.key === key)?.tile ?? THEMES[0].tile;

/** The CSS gradient for a theme's round swatch. */
export const swatchBackground = (t: Theme) =>
  t.swatch.length > 2 ? `conic-gradient(${[...t.swatch, t.swatch[0]].join(', ')})` : `linear-gradient(135deg, ${t.swatch.join(', ')})`;

export type ThemeKey = (typeof THEMES)[number]['key'];

export const DEFAULT_THEME: ThemeKey = 'teal';

const KEYS = new Set<string>(THEMES.map((t) => t.key));

export const isThemeKey = (key: unknown): key is ThemeKey => typeof key === 'string' && KEYS.has(key);

/** A saved value as a theme; anything unknown (or nothing saved) is the default. */
export const themeOrDefault = (key: unknown): ThemeKey => (isThemeKey(key) ? key : DEFAULT_THEME);
