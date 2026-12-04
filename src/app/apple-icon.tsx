import { ImageResponse } from 'next/og';
import { appIconArt } from '@/lib/app-icon';
import { appIdentity } from '@/server/app-identity';

export const size = { width: 180, height: 180 };
export const contentType = 'image/png';
export const dynamic = 'force-dynamic';

export default async function AppleIcon() {
  return new ImageResponse(appIconArt('square', size.width, (await appIdentity()).look), size);
}
