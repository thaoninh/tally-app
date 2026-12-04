import { getDb } from '@/db';
import { currentUser } from '@/server/auth';
import { bugImage } from '@/server/bugs';

/** One of a bug report's screenshots (?index=0 by default), for signed-in users only. */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!(await currentUser())) return Response.redirect(new URL('/login', request.url), 303);
  const id = Number((await params).id);
  if (!Number.isInteger(id) || id <= 0) return new Response('Not found', { status: 404 });
  const index = Number(new URL(request.url).searchParams.get('index') ?? 0);
  const image = await bugImage(await getDb(), id, index);
  if (!image) return new Response('Not found', { status: 404 });
  return new Response(Buffer.from(image.data, 'base64'), {
    headers: { 'Content-Type': image.type, 'Cache-Control': 'private, max-age=86400' },
  });
}
