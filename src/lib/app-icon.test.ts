import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { runInNewContext } from 'node:vm';
import { inflateSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { buildManifest, DEFAULT_LOOK, firstThatFits, ICON_IMAGE_MAX, iconColor, iconLookFrom, isIconColor, PICTURE_TRIES, tallySvg } from './app-icon';
import { ICONS } from './app-icon';
import { themeIconBase, themeTile } from './themes';

const publicFile = (src: string) => readFileSync(join(process.cwd(), 'public', src));

/** Minimal decoder for the 8-bit RGBA, non-interlaced PNGs `pnpm icons` writes. */
function decodePng(file: Buffer) {
  let offset = 8;
  let width = 0;
  let height = 0;
  const idat: Buffer[] = [];
  while (offset < file.length) {
    const length = file.readUInt32BE(offset);
    const type = file.toString('ascii', offset + 4, offset + 8);
    const data = file.subarray(offset + 8, offset + 8 + length);
    if (type === 'IHDR') {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      expect([data[8], data[9], data[12]]).toEqual([8, 6, 0]); // 8-bit, RGBA, not interlaced
    }
    if (type === 'IDAT') idat.push(data);
    offset += 12 + length;
  }
  const raw = inflateSync(Buffer.concat(idat));
  const stride = width * 4;
  const pixels = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)]!;
    for (let x = 0; x < stride; x++) {
      const value = raw[y * (stride + 1) + 1 + x]!;
      const left = x >= 4 ? pixels[y * stride + x - 4]! : 0;
      const up = y > 0 ? pixels[(y - 1) * stride + x]! : 0;
      const upLeft = x >= 4 && y > 0 ? pixels[(y - 1) * stride + x - 4]! : 0;
      const paeth = () => {
        const p = left + up - upLeft;
        const [a, b, c] = [Math.abs(p - left), Math.abs(p - up), Math.abs(p - upLeft)];
        return a <= b && a <= c ? left : b <= c ? up : upLeft;
      };
      const predictor = [0, left, up, (left + up) >> 1, paeth()][filter]!;
      pixels[y * stride + x] = (value + predictor) & 0xff;
    }
  }
  const at = (x: number, y: number) => {
    const i = (y * width + x) * 4;
    return { r: pixels[i]!, g: pixels[i + 1]!, b: pixels[i + 2]!, a: pixels[i + 3]! };
  };
  return { width, height, at };
}

function everyPixel(png: ReturnType<typeof decodePng>) {
  const all = [];
  for (let y = 0; y < png.height; y++) for (let x = 0; x < png.width; x++) all.push({ x, y, ...png.at(x, y) });
  return all;
}

describe('icon files', () => {
  it('exist at the sizes their names promise', () => {
    for (const icon of Object.values(ICONS)) {
      const png = decodePng(publicFile(icon.src));
      expect([png.width, png.height], icon.src).toEqual([icon.size, icon.size]);
    }
    expect(ICONS.notification.size).toBeGreaterThanOrEqual(192);
  });

  it('badge is white shapes on transparent, so Android does not draw a square', () => {
    const pixels = everyPixel(decodePng(publicFile(ICONS.badge.src)));
    const visible = pixels.filter((p) => p.a > 0);
    // Every visible pixel is white; colour would be thrown away by the alpha mask anyway.
    expect(visible.every((p) => p.r > 240 && p.g > 240 && p.b > 240)).toBe(true);
    // A real shape: neither empty nor a filled square.
    const share = visible.length / pixels.length;
    expect(share).toBeGreaterThan(0.15);
    expect(share).toBeLessThan(0.5);
    // Corners are see-through.
    const size = ICONS.badge.size - 1;
    for (const [x, y] of [[0, 0], [size, 0], [0, size], [size, size]]) {
      expect(pixels.find((p) => p.x === x && p.y === y)!.a).toBe(0);
    }
  });

  it('maskable icon fills to the edges and keeps the marks inside the safe zone', () => {
    const png = decodePng(publicFile(ICONS.maskable512.src));
    const pixels = everyPixel(png);
    expect(pixels.every((p) => p.a === 255)).toBe(true);
    const centre = png.width / 2;
    const safeRadius = png.width * 0.4;
    const letter = pixels.filter((p) => p.r > 200 && p.g > 200 && p.b > 200);
    expect(letter.length).toBeGreaterThan(0);
    expect(letter.every((p) => Math.hypot(p.x - centre, p.y - centre) <= safeRadius)).toBe(true);
  });
});

describe('manifest', () => {
  it('lists a maskable icon and plain ones, all pointing at real files', () => {
    const icons = buildManifest('Tally').icons ?? [];
    expect(icons.some((i) => i.purpose === 'maskable' && i.sizes === '512x512')).toBe(true);
    expect(icons.some((i) => i.purpose === 'any' && i.sizes === '192x192')).toBe(true);
    for (const icon of icons.filter((i) => i.src.startsWith('/icons/'))) {
      expect(() => publicFile(icon.src)).not.toThrow();
    }
  });
});

describe('color theme icons', () => {
  it('draws one color as a plain tile and several as a gradient', () => {
    expect(tallySvg('rounded', themeTile('red'))).toContain('fill="#b91c1c"');
    const rainbow = tallySvg('rounded', themeTile('rainbow'));
    expect(rainbow).toContain('<linearGradient id="tile"');
    expect(rainbow).toContain('fill="url(#tile)"');
    expect(rainbow.match(/<stop /g)).toHaveLength(6);
  });

  it("points a theme's manifest at that theme's icons", () => {
    const manifest = buildManifest('Tally', { ...DEFAULT_LOOK, tile: themeTile('unicorn') }, themeIconBase('unicorn'));
    expect(manifest.theme_color).toBe('#f472b6');
    expect(manifest.icons?.map((i) => i.src)).toEqual([
      '/app-icons/theme/unicorn/icon-192.png',
      '/app-icons/theme/unicorn/icon-512.png',
      '/app-icons/theme/unicorn/maskable-512.png',
      '/app-icons/theme/unicorn/apple-180.png',
    ]);
  });
});

describe('service worker', () => {
  it('shows notifications with the colour icon and the white badge', async () => {
    const listeners: Record<string, (event: unknown) => void> = {};
    const shown: { title: string; options: Record<string, unknown> }[] = [];
    let pending: Promise<unknown> = Promise.resolve();
    const self = {
      addEventListener: (type: string, fn: (event: unknown) => void) => (listeners[type] = fn),
      registration: {
        showNotification: async (title: string, options: Record<string, unknown>) => {
          shown.push({ title, options });
        },
      },
    };
    runInNewContext(publicFile('sw.js').toString(), { self });
    listeners.push!({
      data: { json: () => ({ title: 'Large charge', body: '$899 at Apple Store', url: '/inbox' }) },
      waitUntil: (p: Promise<unknown>) => (pending = p),
    });
    await pending;
    expect(shown).toEqual([
      {
        title: 'Large charge',
        options: expect.objectContaining({
          body: '$899 at Apple Store',
          icon: ICONS.notification.src,
          badge: ICONS.badge.src,
          data: { url: '/inbox' },
        }),
      },
    ]);
  });
});

describe('icon color from the spectrum slider', () => {
  it('accepts the named colors and any #rrggbb', () => {
    expect(isIconColor('purple')).toBe(true);
    expect(isIconColor('#1A2b3c')).toBe(true);
    expect(isIconColor('pink')).toBe(false);
    expect(isIconColor('#12345')).toBe(false);
    expect(isIconColor('url(x)')).toBe(false);
    expect(iconColor('#1A2B3C')).toBe('#1a2b3c');
    expect(iconColor('purple')).toBe('#7c3aed');
    expect(iconColor('nope')).toBe('#0f766e');
    const look = iconLookFrom({ ICON_COLOR: '#336699' }, 'MyMoney');
    expect(buildManifest('MyMoney', look).theme_color).toBe('#336699');
  });
});

describe('shrinking a picked picture', () => {
  const sized = (lengths: number[]) => {
    const tried: string[] = [];
    let i = 0;
    const url = firstThatFits((t) => {
      tried.push(`${t.size} ${t.type}`);
      return 'x'.repeat(lengths[i++] ?? 0);
    });
    return { url, tried };
  };

  it('keeps the 512 PNG when it fits', () => {
    expect(sized([1000]).tried).toEqual(['512 image/png']);
  });

  it('falls back to JPEG for a photo too big as PNG (the 700,000-character error)', () => {
    const { url, tried } = sized([900_000, 120_000]);
    expect(url).toHaveLength(120_000);
    expect(tried).toEqual(['512 image/png', '512 image/jpeg']);
  });

  it('gives null when even the smallest is too big', () => {
    const { url, tried } = sized(PICTURE_TRIES.map(() => ICON_IMAGE_MAX + 1));
    expect(url).toBeNull();
    expect(tried).toHaveLength(PICTURE_TRIES.length);
  });
});
