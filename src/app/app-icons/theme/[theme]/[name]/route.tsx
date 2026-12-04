import { ImageResponse } from 'next/og';
import { appIconArt, buildManifest, type IconKind } from '@/lib/app-icon';
import { isThemeKey, themeIconBase, themeTile } from '@/lib/themes';
import { appIdentity } from '@/server/app-identity';

export const dynamic = 'force-dynamic';

/**
 * The app icon in a color theme's colors, and a manifest that points at them, for people who turn on
 * "Use for the app icon too" (Settings → Features). The (app) layout links these in place of the usual
 * icon and manifest. No sign-in needed: they only depend on the theme in the address.
 */
const SIZES: Record<string, { kind: IconKind; size: number }> = {
  'icon-192.png': { kind: 'rounded', size: 192 },
  'icon-512.png': { kind: 'rounded', size: 512 },
  'maskable-512.png': { kind: 'maskable', size: 512 },
  'apple-180.png': { kind: 'square', size: 180 },
};

export async function GET(_request: Request, { params }: { params: Promise<{ theme: string; name: string }> }) {
  const { theme, name } = await params;
  if (!isThemeKey(theme)) return new Response('Not found', { status: 404 });
  const identity = await appIdentity();
  const look = { ...identity.look, tile: themeTile(theme) };
  if (name === 'manifest.webmanifest') {
    return Response.json(buildManifest(identity.name, look, themeIconBase(theme)), {
      headers: { 'Content-Type': 'application/manifest+json', 'Cache-Control': 'public, max-age=300' },
    });
  }
  const spec = SIZES[name];
  if (!spec) return new Response('Not found', { status: 404 });
  return new ImageResponse(appIconArt(spec.kind, spec.size, look), {
    width: spec.size,
    height: spec.size,
    headers: { 'Cache-Control': 'public, max-age=300' },
  });
}
