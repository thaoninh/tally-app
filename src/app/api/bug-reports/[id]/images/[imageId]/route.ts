import { getDb } from '@/db';
import { currentUser } from '@/server/auth';
import { bugImageById } from '@/server/bugs';

/** One screenshot by id, for signed-in users only. Ids never change, so the response can be cached for good. */
export async function GET(request: Request, { params }: { params: Promise<{ id: string; imageId: string }> }) {
  if (!(await currentUser())) return Response.redirect(new URL('/login', request.url), 303);
  const { id, imageId } = await params;
  const bugId = Number(id);
  const image = Number(imageId);
  if (!Number.isInteger(bugId) || bugId <= 0 || !Number.isInteger(image) || image <= 0) return new Response('Not found', { status: 404 });
  const result = await bugImageById(await getDb(), bugId, image);
  if (!result) return new Response('Not found', { status: 404 });
  return new Response(Buffer.from(result.data, 'base64'), {
    headers: { 'Content-Type': result.type, 'Cache-Control': 'private, max-age=31536000, immutable' },
  });
}
