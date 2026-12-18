import { getDb } from '@/db';
import { appName } from '@/lib/app-name';
import { exportFileName, transactionsCsv } from '@/lib/export';
import { todayIso } from '@/lib/format';
import { requireUser } from '@/server/auth';
import { loadExport } from '@/server/export';

/** Settings → Export your data: every transaction as a CSV. Signed-in household members only. */
export async function GET() {
  await requireUser();
  const data = await loadExport(await getDb());
  return new Response(transactionsCsv(data), {
    headers: {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="${exportFileName(appName(), 'transactions', todayIso(), 'csv')}"`,
      'Cache-Control': 'private, no-store',
    },
  });
}
