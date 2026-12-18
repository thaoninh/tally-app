import { describe, expect, it } from 'vitest';
import { contrast, hexToHue, hslToHex, huePalette, normalHue, spectrumGradient } from './hue';

const DARK_SURFACE = '#131a22';

describe('hue colors', () => {
  it('converts HSL to hex and back to a hue', () => {
    expect(hslToHex(0, 100, 50)).toBe('#ff0000');
    expect(hslToHex(120, 100, 50)).toBe('#00ff00');
    expect(hslToHex(240, 100, 50)).toBe('#0000ff');
    expect(hslToHex(0, 0, 100)).toBe('#ffffff');
    expect(hexToHue('#ff0000')).toBe(0);
    expect(hexToHue('#00ff00')).toBe(120);
    expect(hexToHue('#7c3aed')).toBe(262);
    expect(hexToHue('#808080')).toBe(0);
    expect(normalHue(360)).toBe(0);
    expect(normalHue(-30)).toBe(330);
  });

  it('measures contrast like WCAG', () => {
    expect(contrast('#ffffff', '#000000')).toBeCloseTo(21, 5);
    expect(contrast('#777777', '#777777')).toBe(1);
  });

  it('keeps every hue readable: white on the accent, the accent on dark cards', () => {
    for (let h = 0; h < 360; h += 1) {
      const p = huePalette(h);
      expect(contrast(p.accent, '#ffffff'), `hue ${h}`).toBeGreaterThanOrEqual(4.5);
      expect(contrast(p.darkAccent, DARK_SURFACE), `hue ${h}`).toBeGreaterThanOrEqual(4.5);
      expect(contrast(p.darkAccentInk, p.darkAccent), `hue ${h}`).toBeGreaterThanOrEqual(4.5);
      expect(p.accent).toMatch(/^#[0-9a-f]{6}$/);
      expect(p.heroGlow).toMatch(/^#[0-9a-f]{8}$/);
    }
  });

  it('keeps the picked hue in the accent', () => {
    for (const h of [0, 45, 120, 200, 280]) expect(Math.abs(hexToHue(huePalette(h).accent) - h)).toBeLessThanOrEqual(2);
  });

  it('draws the slider track from red round to red', () => {
    const track = spectrumGradient();
    const stops = track.match(/#[0-9a-f]{6}/g)!;
    expect(stops).toHaveLength(13);
    expect(stops[0]).toBe(stops[12]);
  });
});
