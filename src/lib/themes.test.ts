import { describe, expect, it } from 'vitest';
import { DEFAULT_THEME, isThemeKey, THEMES, themeOrDefault } from './themes';

describe('themes', () => {
  it('has the default teal plus purple, yellow gold, blue and the fun ones', () => {
    expect(THEMES.map((t) => t.key)).toEqual(['teal', 'purple', 'gold', 'blue', 'red', 'orange', 'green', 'rainbow', 'unicorn']);
    expect(THEMES.filter((t) => t.fun).map((t) => t.key)).toEqual(['red', 'orange', 'green', 'rainbow', 'unicorn']);
    expect(THEMES.every((t) => t.fun === (t.icon !== null))).toBe(true);
    expect(DEFAULT_THEME).toBe('teal');
  });

  it('falls back to teal for missing or unknown values', () => {
    expect(themeOrDefault(null)).toBe('teal');
    expect(themeOrDefault(undefined)).toBe('teal');
    expect(themeOrDefault('pink')).toBe('teal');
    expect(themeOrDefault('blue')).toBe('blue');
    expect(isThemeKey('gold')).toBe(true);
    expect(themeOrDefault('unicorn')).toBe('unicorn');
    expect(isThemeKey(3)).toBe(false);
  });
});
