/**
 * Writes the static PNG icons in public/icons/ from the shared artwork in src/lib/app-icon.tsx.
 * Run `pnpm icons` after changing the artwork, and commit the PNGs.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { ImageResponse } from 'next/og';
import { appIconArt, ICONS, type IconKind } from '../src/lib/app-icon';

const kinds: Record<keyof typeof ICONS, IconKind> = {
  notification: 'rounded',
  badge: 'badge',
  any192: 'rounded',
  any512: 'rounded',
  maskable512: 'maskable',
};

const outDir = join(process.cwd(), 'public');
mkdirSync(join(outDir, 'icons'), { recursive: true });
for (const [name, kind] of Object.entries(kinds) as [keyof typeof ICONS, IconKind][]) {
  const { src, size } = ICONS[name];
  const png = await new ImageResponse(appIconArt(kind, size), { width: size, height: size }).arrayBuffer();
  writeFileSync(join(outDir, src), Buffer.from(png));
  console.log(`${src} (${size}×${size})`);
}
