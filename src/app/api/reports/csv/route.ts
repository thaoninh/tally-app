import { getDb } from '@/db';
import { todayIso } from '@/lib/format';
import { parseReportKind, parseReportQuery, reportCsv, reportDetail } from '@/lib/report';
import { currentUser } from '@/server/auth';
import { loadReport } from '@/server/report-view';

/** The rows behind a report view, as CSV. Signed-in users only. */
export async function GET(request: Request) {
  if (!(await currentUser())) return Response.redirect(new URL('/login', request.url), 303);
  const params = Object.fromEntries(new URL(request.url).searchParams);
  const query = parseReportQuery(params, todayIso());
  // With `kind` (from a Cash flow tile's detail page): that kind's rows, the ones the tile adds up.
  const kind = parseReportKind(params.kind);
  const { rows, filtered, look } = await loadReport(await getDb(), query);
  return new Response(reportCsv(kind ? reportDetail(filtered, kind).rows : rows, look), {
    headers: {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="tally-${kind ?? query.tab}-${query.from}-to-${query.to}.csv"`,
      'Cache-Control': 'private, no-store',
    },
  });
}
