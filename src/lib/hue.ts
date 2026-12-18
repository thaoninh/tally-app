/**
 * Colors picked by sliding along the color spectrum (Settings → Features → Color theme, and Settings →
 * Name and icon). A spot on the slider is a hue, 0–359; everything else (the accent, its soft tint, the
 * Home card, dark mode) is worked out here so it stays readable: white text on the accent and the accent
 * on dark mode's cards both keep at least 4.5:1 contrast, whatever hue is picked.
 */

export const HUE_MAX = 359;

/** A hue as a whole number 0–359 (wraps around, so 360 is red again). */
export const normalHue = (h: number): number => (((Math.round(h) % 360) + 360) % 360);

/** HSL (hue in degrees, saturation and lightness in percent) as #rrggbb. */
export function hslToHex(h: number, s: number, l: number): string {
  const sat = s / 100;
  const light = l / 100;
  const a = sat * Math.min(light, 1 - light);
  const channel = (n: number) => {
    const k = (n + normalHue(h) / 30) % 12;
    const v = light - a * Math.max(-1, Math.min(k - 3, 9 - k, 1));
    return Math.round(v * 255)
      .toString(16)
      .padStart(2, '0');
  };
  return `#${channel(0)}${channel(8)}${channel(4)}`;
}

const rgb = (hex: string): [number, number, number] => {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
};

/** The hue (0–359) of a #rrggbb color; grays give 0. */
export function hexToHue(hex: string): number {
  const [r, g, b] = rgb(hex).map((v) => v / 255) as [number, number, number];
  const max = Math.max(r, g, b);
  const d = max - Math.min(r, g, b);
  if (d === 0) return 0;
  const h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return normalHue(h * 60);
}

/** WCAG relative luminance of a #rrggbb color. */
function luminance(hex: string): number {
  const [r, g, b] = rgb(hex).map((v) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** WCAG contrast ratio between two #rrggbb colors (1–21). */
export function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}

/** Dark mode's card color (globals.css --surface), which the dark accent has to stand out on. */
const DARK_SURFACE = '#131a22';
const READABLE = 4.5;

/** The most colorful lightness (stepping from `start` by `step`) that still passes `ok`. */
function lightness(h: number, s: number, start: number, step: number, ok: (hex: string) => boolean): string {
  for (let l = start; l > 0 && l < 100; l += step) {
    const hex = hslToHex(h, s, l);
    if (ok(hex)) return hex;
  }
  return hslToHex(h, s, step < 0 ? 0 : 100);
}

export type HuePalette = {
  /** Buttons and links; white text on it is readable. Also the app icon's tile. */
  accent: string;
  accentSoft: string;
  /** The Home net-worth card's gradient (white text on it). */
  heroFrom: string;
  heroVia: string;
  heroTo: string;
  /** The glow on the Home card, with alpha. */
  heroGlow: string;
  darkAccent: string;
  darkAccentInk: string;
  darkAccentSoft: string;
};

/** Every theme color for one hue. */
export function huePalette(hue: number): HuePalette {
  const h = normalHue(hue);
  const accent = lightness(h, 75, 46, -1, (hex) => contrast(hex, '#ffffff') >= READABLE);
  return {
    accent,
    accentSoft: hslToHex(h, 85, 92),
    heroFrom: lightness(h, 80, 50, -1, (hex) => contrast(hex, '#ffffff') >= 3),
    heroVia: accent,
    heroTo: hslToHex(h + 25, 70, 26),
    heroGlow: `${hslToHex(h + 50, 90, 70)}38`,
    darkAccent: lightness(h, 85, 58, 1, (hex) => contrast(hex, DARK_SURFACE) >= READABLE),
    darkAccentInk: hslToHex(h, 60, 10),
    darkAccentSoft: hslToHex(h, 45, 17),
  };
}

/** The slider's track: the spectrum as the accents it will actually give. */
export function spectrumGradient(): string {
  const stops = Array.from({ length: 13 }, (_, i) => huePalette(i * 30).accent);
  return `linear-gradient(to right, ${stops.join(', ')})`;
}
