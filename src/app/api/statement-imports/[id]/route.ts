import { getDb } from '@/db';
import { currentUser } from '@/server/auth';
import { statementImportById } from '@/server/statement-import';

/** What Tally read from one imported statement, as JSON, for signed-in users only. */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!(await currentUser())) return Response.redirect(new URL('/login', request.url), 303);
  const id = Number((await params).id);
  if (!Number.isInteger(id) || id <= 0) return new Response('Not found', { status: 404 });
  const row = await statementImportById(await getDb(), id);
  if (!row) return new Response('Not found', { status: 404 });
  return new Response(JSON.stringify(row, null, 2), {
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'private, no-store' },
  });
}
