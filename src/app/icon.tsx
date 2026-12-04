import { ImageResponse } from 'next/og';
import { appIconArt } from '@/lib/app-icon';
import { appIdentity } from '@/server/app-identity';

export const size = { width: 512, height: 512 };
export const contentType = 'image/png';
export const dynamic = 'force-dynamic';

export default async function Icon() {
  return new ImageResponse(appIconArt('rounded', size.width, (await appIdentity()).look), size);
}
