import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { huePalette } from './hue';
import {
  chooseTheme,
  DEFAULT_THEME,
  hueThemeKey,
  isThemeKey,
  sliderHue,
  slideTheme,
  themeAttributes,
  themeHue,
  themeLabel,
  themePicker,
  THEMES,
  themeOrDefault,
  themeTile,
} from './themes';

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

  it('takes a color picked on the spectrum slider as hue-<0..359>', () => {
    expect(hueThemeKey(210)).toBe('hue-210');
    expect(hueThemeKey(360)).toBe('hue-0');
    expect(isThemeKey('hue-0')).toBe(true);
    expect(isThemeKey('hue-359')).toBe(true);
    expect(isThemeKey('hue-360')).toBe(false);
    expect(isThemeKey('hue-')).toBe(false);
    expect(isThemeKey('hue-12a')).toBe(false);
    expect(themeOrDefault('hue-400')).toBe('teal');
    expect(themeOrDefault('hue-42')).toBe('hue-42');
    expect(themeHue('blue')).toBeNull();
    expect(themeLabel('hue-42')).toBe('Your color');
    expect(themeLabel('gold')).toBe('Yellow gold');
    // Fits the save action's 20-character limit.
    expect(hueThemeKey(359).length).toBeLessThanOrEqual(20);
  });

  it('puts the hue colors on the wrapper and the app icon', () => {
    const p = huePalette(200);
    const { 'data-theme': attribute, style } = themeAttributes('hue-200');
    expect(attribute).toBe('custom');
    expect(style?.['--hue-accent']).toBe(p.accent);
    expect(style?.['--hue-dark-accent']).toBe(p.darkAccent);
    expect(themeTile('hue-200')).toEqual([p.accent]);
    expect(themeAttributes('purple')).toEqual({ 'data-theme': 'purple' });
  });

  it('has CSS for the slider-picked theme', () => {
    const css = readFileSync(join(process.cwd(), 'src/app/globals.css'), 'utf8');
    for (const name of Object.keys(themeAttributes('hue-1').style!)) expect(css).toContain(`var(${name})`);
  });
});

describe('the theme picker (polish 2026-12-18)', () => {
  it('moves the slider to a named theme when it is chosen after sliding', () => {
    const purple = themePicker('purple');
    expect(purple.hue).toBe(sliderHue('purple'));
    const slid = slideTheme(purple, 291);
    expect(slid).toEqual({ chosen: 'purple', shown: 'hue-291', hue: 291 });
    const saved = chooseTheme(slid, 'hue-291');
    expect(saved).toEqual({ next: { chosen: 'hue-291', shown: 'hue-291', hue: 291 }, paint: false, save: true });
    const teal = chooseTheme(saved.next, 'teal');
    expect(teal.next).toEqual({ chosen: 'teal', shown: 'teal', hue: sliderHue('teal') });
    expect(teal.next.hue).not.toBe(291);
    expect(teal.paint).toBe(true);
    expect(teal.save).toBe(true);
  });

  it('repaints the chosen theme when a slid color was showing but not saved', () => {
    const slid = slideTheme(themePicker('purple'), 300);
    const again = chooseTheme(slid, 'purple');
    expect(again.paint).toBe(true);
    expect(again.save).toBe(false);
    expect(again.next).toEqual(themePicker('purple'));
  });

  it('does nothing for the theme already shown and saved', () => {
    expect(chooseTheme(themePicker('blue'), 'blue')).toEqual({ next: themePicker('blue'), paint: false, save: false });
  });

  it('puts the slider at a saved slider color, else at the theme tile color', () => {
    expect(sliderHue('hue-42')).toBe(42);
    expect(sliderHue('teal')).toBe(175);
    expect(sliderHue('teal')).not.toBe(sliderHue('purple'));
  });
});
