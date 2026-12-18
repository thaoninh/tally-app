import { getDb } from '@/db';
import { appName } from '@/lib/app-name';
import { backupJson, exportFileName } from '@/lib/export';
import { todayIso } from '@/lib/format';
import { requireUser } from '@/server/auth';
import { loadExport } from '@/server/export';

/** Settings → Export your data: one JSON file with the household's data (no bank keys). Signed-in only. */
export async function GET() {
  await requireUser();
  const data = await loadExport(await getDb());
  const name = appName();
  return new Response(backupJson(data, { appName: name, exportedAt: new Date().toISOString() }), {
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Content-Disposition': `attachment; filename="${exportFileName(name, 'backup', todayIso(), 'json')}"`,
      'Cache-Control': 'private, no-store',
    },
  });
}
