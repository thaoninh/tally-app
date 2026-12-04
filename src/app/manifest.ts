import type { MetadataRoute } from 'next';
import { buildManifest } from '@/lib/app-icon';
import { appIdentity } from '@/server/app-identity';

export const dynamic = 'force-dynamic';

export default async function manifest(): Promise<MetadataRoute.Manifest> {
  const { name, look } = await appIdentity();
  return buildManifest(name, look);
}
