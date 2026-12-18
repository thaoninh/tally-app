import { Download } from 'lucide-react';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { Card, Empty, Money, PageHeader } from '@/components/ui';
import { getDb } from '@/db';
import { AREA_LABELS, longDate, shortDate, todayIso } from '@/lib/format';
import { parseReportKind, parseReportQuery, reportDetail, reportKindQuery, reportQueryString, type ReportTxn } from '@/lib/report';
import { requireUser } from '@/server/auth';
import { loadReport } from '@/server/report-view';

export const metadata = { title: 'Report details' };

/** Opens Transactions on this one transaction (its name, account and day). */
function transactionHref(r: ReportTxn) {
  const s = new URLSearchParams({ q: r.description, from: r.date, to: r.date });
  if (r.accountId) s.set('account', String(r.accountId));
  return `/transactions?${s}`;
}

export default async function ReportDetailPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  await requireUser();
  const params = await searchParams;
  const query = parseReportQuery(params, todayIso());
  const kind = parseReportKind(params.kind);
  if (!kind) redirect(`/reports${reportQueryString(query)}`);

  const { filtered, look } = await loadReport(await getDb(), query);
  // The same rows the Cash flow tiles add up, so the total here equals the tile.
  const d = reportDetail(filtered, kind);
  const label = kind === 'income' ? 'income' : 'spending';
  // Opened from a pie slice (sliceHref) or a filtered view: say what it's narrowed to.
  const narrowed = [
    ...query.categories.map((id) => look.category(id)).filter((c) => c !== undefined).map((c) => `${c.emoji} ${c.name}`),
    ...query.areas.map((a) => AREA_LABELS[a]),
    ...query.accounts.map((id) => (id === 0 ? 'Income tab (estimated)' : look.account(id))).filter((a) => a !== undefined),
  ];
  const csvHref = `/api/reports/csv${reportKindQuery(query, kind)}`;

  const row = (r: ReportTxn, i: number, linked: boolean) => {
    const category = r.categoryId === null ? undefined : look.category(r.categoryId);
    const account = r.accountId === 0 ? 'Income tab (estimated)' : look.account(r.accountId);
    const body = (
      <>
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-medium">{r.merchant || r.description}</p>
          <p className="truncate text-xs text-muted">
            {[shortDate(r.date), category && `${category.emoji} ${category.name}`, account].filter(Boolean).join(' · ')}
          </p>
        </div>
        <Money cents={r.cents} className="shrink-0 font-medium" />
      </>
    );
    const key = r.id !== null ? `${r.id}-${r.splitId ?? ''}` : `est-${r.fromMortgage ?? r.fromIncome ?? ''}-${r.date}-${i}`;
    return linked && r.id !== null ? (
      <Link key={key} href={transactionHref(r)} className="flex items-center justify-between gap-3 px-1 py-2.5 hover:bg-surface-2">
        {body}
      </Link>
    ) : (
      <div key={key} className="flex items-center justify-between gap-3 px-1 py-2.5">
        {body}
      </div>
    );
  };

  const totalLine = (text: string, cents: number) => (
    <div className="mt-3 flex items-center justify-between border-t border-line pt-3">
      <span className="text-sm font-medium">{text}</span>
      <Money cents={cents} className="font-semibold" />
    </div>
  );

  return (
    <>
      <PageHeader
        title={`Total ${label}`}
        subtitle={[...narrowed, `${longDate(query.from)} – ${longDate(query.to)}`].join(' · ')}
        actions={
          <Link href={`/reports${reportQueryString(query)}`} className="text-sm font-medium text-accent">
            Back to Reports
          </Link>
        }
      />

      <div className="mb-4 grid grid-cols-2 gap-3">
        <div className="card p-4 text-center">
          {/* The Summary's rule (amountTone): + and green for money in, plain for money out. */}
          <Money cents={d.total} signed={kind === 'income'} colored={kind === 'income'} className="block text-xl font-semibold sm:text-2xl" />
          <p className="mt-1 text-sm text-muted">Total {label}</p>
        </div>
        <div className="card p-4 text-center">
          <p className="num text-xl font-semibold sm:text-2xl">{d.rows.length}</p>
          <p className="mt-1 text-sm text-muted">Rows</p>
        </div>
      </div>

      {d.estimated.length > 0 && (
        <Card title="Estimated by Tally" className="mb-4">
          <p className="mb-2 text-sm text-muted">
            Not bank transactions: {kind === 'income' ? 'deposits you entered on the Income tab' : 'mortgage payments from the Mortgages tab'}.
          </p>
          <div className="divide-y divide-line">{d.estimated.map((r, i) => row(r, i, false))}</div>
          {totalLine('Estimated total', d.estimatedTotal)}
        </Card>
      )}

      <Card
        title="Transactions"
        action={
          <a href={csvHref} className="flex items-center gap-1.5 text-sm font-semibold text-accent">
            <Download className="size-4" aria-hidden />
            Download CSV
          </a>
        }
      >
        {d.actual.length === 0 ? <Empty>No transactions match.</Empty> : <div className="divide-y divide-line">{d.actual.map((r, i) => row(r, i, true))}</div>}
        {d.actual.length > 0 && totalLine('Transactions total', d.actualTotal)}
      </Card>
    </>
  );
}
