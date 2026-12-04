import { ImageResponse } from 'next/og';
import { appIconArt, type IconKind } from '@/lib/app-icon';
import { appIdentity } from '@/server/app-identity';

export const dynamic = 'force-dynamic';

/** Home-screen and notification icons for a custom name or look (bug #34); see manifest.ts. */
const SIZES: Record<string, { kind: IconKind; size: number }> = {
  'icon-192.png': { kind: 'rounded', size: 192 },
  'icon-512.png': { kind: 'rounded', size: 512 },
  'maskable-512.png': { kind: 'maskable', size: 512 },
  'notification-192.png': { kind: 'rounded', size: 192 },
  'badge-96.png': { kind: 'badge', size: 96 },
};

export async function GET(_request: Request, { params }: { params: Promise<{ name: string }> }) {
  const spec = SIZES[(await params).name];
  if (!spec) return new Response('Not found', { status: 404 });
  const { look } = await appIdentity();
  return new ImageResponse(appIconArt(spec.kind, spec.size, look), {
    width: spec.size,
    height: spec.size,
    headers: { 'Cache-Control': 'public, max-age=300' },
  });
}
