import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { contrastRatio, cssTokens } from './contrast';

const css = readFileSync(join(__dirname, '../app/globals.css'), 'utf8');
const light = cssTokens(css, ':root {');
const dark = cssTokens(css, '@media (prefers-color-scheme: dark) {\n  :root {');

describe('contrastRatio', () => {
  it('matches the WCAG reference values', () => {
    expect(contrastRatio('#000000', '#ffffff')).toBeCloseTo(21, 5);
    expect(contrastRatio('#ffffff', '#ffffff')).toBeCloseTo(1, 5);
    expect(contrastRatio('#767676', '#ffffff')).toBeCloseTo(4.54, 2);
  });
});

describe('theme text colors meet WCAG AA (4.5:1) on every background', () => {
  for (const [name, tokens] of [['light', light], ['dark', dark]] as const) {
    it(`${name}: tokens were found`, () => {
      for (const key of ['bg', 'surface', 'surface-2', 'ink', 'muted']) expect(tokens[key], key).toMatch(/^#/);
    });
    for (const text of ['ink', 'muted', 'pos', 'neg', 'warn']) {
      for (const background of ['bg', 'surface', 'surface-2']) {
        it(`${name}: ${text} on ${background}`, () => {
          expect(contrastRatio(tokens[text]!, tokens[background]!)).toBeGreaterThanOrEqual(4.5);
        });
      }
    }
  }
});
