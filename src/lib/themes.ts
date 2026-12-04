/**
 * Color themes each person can pick in Settings → Features. The theme only swaps Tally's accent colors
 * (buttons, links, switches, the Home net-worth card); the colors themselves live in globals.css under
 * `[data-theme=…]`. Teal is the original look and the default.
 */
export const THEMES = [
  { key: 'teal', label: 'Teal', swatch: ['#14b8a6', '#0f766e'] },
  { key: 'purple', label: 'Purple', swatch: ['#a78bfa', '#7c3aed'] },
  { key: 'gold', label: 'Yellow gold', swatch: ['#facc15', '#a16207'] },
  { key: 'blue', label: 'Blue', swatch: ['#60a5fa', '#1d4ed8'] },
] as const;

export type ThemeKey = (typeof THEMES)[number]['key'];

export const DEFAULT_THEME: ThemeKey = 'teal';

const KEYS = new Set<string>(THEMES.map((t) => t.key));

export const isThemeKey = (key: unknown): key is ThemeKey => typeof key === 'string' && KEYS.has(key);

/** A saved value as a theme; anything unknown (or nothing saved) is the default. */
export const themeOrDefault = (key: unknown): ThemeKey => (isThemeKey(key) ? key : DEFAULT_THEME);
