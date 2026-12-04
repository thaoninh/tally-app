import { Download } from 'lucide-react';
import Link from 'next/link';
import { ChartHeader, ReportBars, ReportPie, ReportSankey, ReportToolbar } from '@/components/Reports';
import { Card, Money } from '@/components/ui';
import { getDb } from '@/db';
import { isTopLevelChoice } from '@/lib/categories';
import { longDate, money } from '@/lib/format';
import {
  foldSlices,
  groupTotals,
  monthlyTotals,
  OTHER_KEY,
  parseReportQuery,
  REPORT_GROUPS,
  reportDetailHref,
  reportQueryString,
  sankeyData,
  summarizeReport,
  type ReportTxn,
} from '@/lib/report';
import { todayIso } from '@/lib/format';
import { requireUser } from '@/server/auth';
import { loadReport } from '@/server/report-view';
import { listSavedReports } from '@/server/reports';

export const metadata = { title: 'Reports' };

function Tile({ label, cents, tone, text, href }: { label: string; cents?: number; tone?: 'pos' | 'neg'; text?: string; href?: string }) {
  const content = (
    <>
      <p className={`num text-xl font-semibold sm:text-2xl ${tone === 'pos' ? 'text-pos' : tone === 'neg' ? 'text-neg' : ''}`}>{text ?? money(cents ?? 0)}</p>
      <p className="mt-1 text-sm text-muted">{label}</p>
    </>
  );
  if (href) {
    return (
      <Link href={href} className="card block p-4 text-center transition hover:shadow-md sm:p-5">
        {content}
      </Link>
    );
  }
  return (
    <div className="card p-4 text-center sm:p-5">
      {content}
    </div>
  );
}

function SummaryCard({ rows, csvHref }: { rows: ReportTxn[]; csvHref: string }) {
  const s = summarizeReport(rows);
  const estimates = rows.filter((r) => r.source === 'estimate').length;
  const fromReport = rows.filter((r) => r.source === 'report').length;
  const line = (label: string, value: React.ReactNode) => (
    <div className="flex items-center justify-between gap-3 py-2.5 text-sm">
      <dt className="text-muted">{label}</dt>
      <dd className="text-right">{value}</dd>
    </div>
  );
  return (
    <section className="card flex flex-col">
      <h2 className="border-b border-line px-5 py-4 text-lg font-semibold">Summary</h2>
      <dl className="flex-1 divide-y divide-line px-5">
        {line('Total transactions', <span className="num">{s.count}</span>)}
        {line('Largest transaction', <Money cents={s.largest} signed colored className="font-medium" />)}
        {line('Average transaction', <Money cents={s.average} signed colored className="font-medium" />)}
        {line('Total income', <Money cents={s.income} signed colored className="font-medium" />)}
        {line('Total spending', <Money cents={s.spending} className="font-medium" />)}
        {line('First transaction', s.first ? longDate(s.first) : '—')}
        {line('Last transaction', s.last ? longDate(s.last) : '—')}
      </dl>
      {(estimates > 0 || fromReport > 0) && (
        <p className="px-5 pb-3 text-xs text-muted">
          {[estimates && `${estimates} estimated by Tally (mortgage payments, Income-tab deposits)`, fromReport && `${fromReport} filled in from a report`].filter(Boolean).join(' · ')}
        </p>
      )}
      <a href={csvHref} className="flex items-center justify-center gap-2 border-t border-line px-5 py-3 text-sm font-semibold text-accent">
        <Download className="size-4" aria-hidden />
        Download CSV
      </a>
    </section>
  );
}

export default async function ReportsPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  await requireUser();
  const query = parseReportQuery(await searchParams, todayIso());
  const db = await getDb();
  const [{ rows, filtered, categoryList, accountList, look }, saved] = await Promise.all([loadReport(db, query), listSavedReports(db)]);
  const qs = reportQueryString(query);
  const csvHref = `/api/reports/csv${qs}`;
  const toggleAll = `/reports${reportQueryString(query, { all: !query.all })}`;
  const groupLabel = REPORT_GROUPS.find((g) => g.key === query.group)!.label.replace(/^By /, '');

  const toolbar = (
    <ReportToolbar
      query={query}
      saved={saved.map((s) => ({ id: s.id, name: s.name, query: s.query }))}
      accounts={[
        ...accountList.filter((a) => !a.hidden && a.type !== 'real_estate' && a.type !== 'investment' && a.type !== 'retirement').map((a) => ({ id: a.id, name: `${a.name}${a.mask ? ` ··${a.mask}` : ''}` })),
        { id: 0, name: 'Income tab (estimated)' },
      ]}
      categories={categoryList.filter((c) => c.kind !== 'transfer' && (isTopLevelChoice(c) || c.parentId !== null)).map((c) => ({ id: c.id, name: look.categoryLabel(c.id), emoji: c.emoji }))}
    />
  );

  let chart: React.ReactNode;
  let csv: (string | number)[][];
  if (query.tab === 'cashflow') {
    const s = summarizeReport(filtered);
    if (query.chart === 'sankey') {
      const data = sankeyData(filtered, look, query.all);
      csv = [['From', 'To', 'Amount'], ...data.links.map((l) => [data.nodes[l.source]!.name, data.nodes[l.target]!.name, (l.value / 100).toFixed(2)])];
      chart = <ReportSankey data={data} />;
    } else {
      const income = filtered.filter((r) => r.kind === 'income');
      const spend = filtered.filter((r) => r.kind === 'expense');
      const one = (r: ReportTxn[], key: string) => monthlyTotals(r, 'area', look, [], query.from, query.to).map((m) => ({ month: m.month, [key]: Number(m[OTHER_KEY] ?? 0) }));
      const inc = one(income, 'income');
      const out = one(spend, 'expenses');
      const data = inc.map((m, i) => ({ ...m, ...out[i] }));
      csv = [['Month', 'Income', 'Expenses'], ...data.map((d) => [d.month, (Number(d.income) / 100).toFixed(2), (Number(d.expenses) / 100).toFixed(2)])];
      chart = (
        <ReportBars
          data={data}
          series={[
            { key: 'income', label: 'Income', colorKey: 'area:net', stack: 'in' },
            { key: 'expenses', label: 'Expenses', colorKey: 'c:7', stack: 'out' },
          ]}
        />
      );
    }
    return (
      <>
        {toolbar}
        <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
          <Tile label="Total income" cents={s.income} tone="pos" href={reportDetailHref(query, 'income')} />
          <Tile label="Total expenses" cents={s.spending} tone="neg" href={reportDetailHref(query, 'expense')} />
          <Tile label="Total net income" cents={s.net} />
          <Tile label="Savings rate" text={s.savingsRate === null ? '—' : `${(Math.round(s.savingsRate * 1000) / 10).toFixed(1)}%`} />
        </div>
        <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_18rem]">
          <Card className="min-w-0">
            <ChartHeader query={query} csvName={`tally-cash-flow-${query.from}-to-${query.to}.csv`} csv={csv} groups={false} />
            {chart}
            {query.chart === 'sankey' && (
              <p className="mt-3 text-xs text-muted">
                Fixed costs are the transactions you marked as fixed, plus mortgage payments Tally estimates. Percentages are of total income.{' '}
                <a href={toggleAll} className="font-semibold text-accent">{query.all ? 'Group small categories' : 'Show every category'}</a>
              </p>
            )}
          </Card>
          <SummaryCard rows={filtered} csvHref={csvHref} />
        </div>
      </>
    );
  }

  const all = groupTotals(rows, query.group, look);
  const slices = foldSlices(all, query.all);
  const total = all.reduce((sum, x) => sum + x.cents, 0);
  if (query.chart === 'bar') {
    const barSlices = foldSlices(all, false);
    const data = monthlyTotals(rows, query.group, look, barSlices.filter((x) => x.key !== OTHER_KEY), query.from, query.to);
    csv = [['Month', ...barSlices.map((x) => x.label)], ...data.map((d) => [d.month, ...barSlices.map((x) => (Number(d[x.key] ?? 0) / 100).toFixed(2))])];
    chart = <ReportBars data={data} series={barSlices.map((x) => ({ key: x.key, label: x.label, colorKey: x.colorKey }))} />;
  } else {
    csv = [[groupLabel, 'Amount', 'Percent'], ...all.map((x) => [x.label, (x.cents / 100).toFixed(2), total ? ((x.cents / total) * 100).toFixed(1) : '0'])];
    chart = <ReportPie slices={slices} total={total} showAllHref={toggleAll} showingAll={query.all} canShowAll={all.length > 8} />;
  }
  return (
    <>
      {toolbar}
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_18rem]">
        <Card className="min-w-0">
          <ChartHeader query={query} csvName={`tally-${query.tab}-${query.from}-to-${query.to}.csv`} csv={csv} />
          {chart}
        </Card>
        <SummaryCard rows={rows} csvHref={csvHref} />
      </div>
    </>
  );
}
