import { describe, expect, it } from 'vitest';
import { DEFAULT_THEME, isThemeKey, THEMES, themeOrDefault } from './themes';

describe('themes', () => {
  it('has the default teal plus purple, yellow gold and blue', () => {
    expect(THEMES.map((t) => t.key)).toEqual(['teal', 'purple', 'gold', 'blue']);
    expect(DEFAULT_THEME).toBe('teal');
  });

  it('falls back to teal for missing or unknown values', () => {
    expect(themeOrDefault(null)).toBe('teal');
    expect(themeOrDefault(undefined)).toBe('teal');
    expect(themeOrDefault('pink')).toBe('teal');
    expect(themeOrDefault('blue')).toBe('blue');
    expect(isThemeKey('gold')).toBe(true);
    expect(isThemeKey(3)).toBe(false);
  });
});
