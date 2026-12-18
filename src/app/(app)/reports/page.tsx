import { Download } from 'lucide-react';
import Link from 'next/link';
import { ChartHeader, ReportBars, ReportPie, ReportSankey, ReportToolbar } from '@/components/Reports';
import { Card, Money } from '@/components/ui';
import { getDb } from '@/db';
import { accountDisplayName } from '@/lib/account-names';
import { isTopLevelChoice } from '@/lib/categories';
import { FIXED_COSTS_DEFINITION } from '@/lib/fixed-costs';
import { longDate, money, percent, signedMoney } from '@/lib/format';
import {
  foldSlices,
  groupsLeftOut,
  groupTotals,
  monthlyTotals,
  OTHER_KEY,
  parseReportQuery,
  REPORT_GROUPS,
  reportDetailHref,
  reportQueryString,
  sankeyData,
  sliceHref,
  summarizeReport,
  type ReportTxn,
  type SankeyData,
} from '@/lib/report';
import { todayIso } from '@/lib/format';
import { requireUser } from '@/server/auth';
import { loadReport } from '@/server/report-view';
import { listSavedReports } from '@/server/reports';

export const metadata = { title: 'Reports' };

/** A Cash flow tile. Amounts follow the Summary's rule (`Money`/`amountTone`): + and green for money in, plain for money out, red only for a warning such as spending more than came in. */
function Tile({ label, children, href }: { label: string; children: React.ReactNode; href?: string }) {
  const content = (
    <>
      <p className="text-xl font-semibold sm:text-2xl">{children}</p>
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

function SummaryCard({ rows, csvHref, net = false }: { rows: ReportTxn[]; csvHref: string; /** Show the net line (Cash flow, where it reconciles with the Sankey). */ net?: boolean }) {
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
        {line('Total spending', <Money cents={-s.spending} signed colored className="font-medium" />)}
        {net && line('Net income', <Money cents={s.net} signed colored warn className="font-medium" />)}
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

/** What the Sankey drew on the other side, so it adds up to the Summary to the cent. */
function SankeyReconcile({ data }: { data: SankeyData }) {
  const refunds = data.reversed.filter((r) => r.side === 'spending');
  const paidBack = data.reversed.filter((r) => r.side === 'income');
  const list = (xs: typeof data.reversed) => xs.map((x) => `${x.emoji} ${x.label} ${money(x.cents)}`).join(', ');
  return (
    <p>
      To add up to the Summary to the cent:{' '}
      {refunds.length > 0 && <>more was refunded than spent in {list(refunds)}, so {refunds.length === 1 ? 'it is' : 'they are'} drawn as money in (“refunds”). </>}
      {paidBack.length > 0 && <>More income went back out than came in for {list(paidBack)}, so {paidBack.length === 1 ? 'it is' : 'they are'} drawn as money out (“paid back”). </>}
      Summary nets them: income <span className="num font-semibold text-ink">{signedMoney(data.income)}</span>, spending{' '}
      <span className="num font-semibold text-ink">{signedMoney(-data.spending)}</span>, net{' '}
      <span className="num font-semibold text-ink">{signedMoney(data.net)}</span>.
    </p>
  );
}

export default async function ReportsPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  await requireUser();
  const today = todayIso();
  const query = parseReportQuery(await searchParams, today);
  const db = await getDb();
  const [{ rows, filtered, categoryList, accountList, look }, saved] = await Promise.all([loadReport(db, query), listSavedReports(db)]);
  const qs = reportQueryString(query);
  const csvHref = `/api/reports/csv${qs}`;
  const toggleAll = `/reports${reportQueryString(query, { all: !query.all })}`;
  const groupLabel = REPORT_GROUPS.find((g) => g.key === query.group)!.label.replace(/^By /, '');

  const toolbar = (
    <ReportToolbar
      query={query}
      today={today}
      saved={saved.map((s) => ({ id: s.id, name: s.name, query: s.query }))}
      accounts={[
        ...accountList.filter((a) => !a.hidden && a.type !== 'real_estate' && a.type !== 'investment' && a.type !== 'retirement').map((a) => ({ id: a.id, name: accountDisplayName(a) })),
        { id: 0, name: 'Income tab (estimated)' },
      ]}
      categories={categoryList.filter((c) => c.kind !== 'transfer' && (isTopLevelChoice(c) || c.parentId !== null)).map((c) => ({ id: c.id, name: look.categoryLabel(c.id), emoji: c.emoji }))}
    />
  );

  let chart: React.ReactNode;
  let csv: (string | number)[][];
  if (query.tab === 'cashflow') {
    const s = summarizeReport(filtered);
    let sankey: SankeyData | null = null;
    if (query.chart === 'sankey') {
      const data = (sankey = sankeyData(filtered, look, query.all));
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
          <Tile label="Total income" href={reportDetailHref(query, 'income')}>
            <Money cents={s.income} signed colored />
          </Tile>
          <Tile label="Total spending" href={reportDetailHref(query, 'expense')}>
            <Money cents={-s.spending} signed colored />
          </Tile>
          <Tile label="Net income">
            <Money cents={s.net} signed colored warn />
          </Tile>
          <Tile label="Savings rate">
            <span className={`num ${s.savingsRate !== null && s.savingsRate < 0 ? 'text-neg' : ''}`}>{percent(s.savingsRate)}</span>
          </Tile>
        </div>
        <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_18rem]">
          <Card className="min-w-0">
            <ChartHeader query={query} csvName={`tally-cash-flow-${query.from}-to-${query.to}.csv`} csv={csv} groups={false} />
            {chart}
            {sankey && (
              <div className="mt-3 space-y-2 text-xs text-muted">
                {sankey.reversed.length > 0 && <SankeyReconcile data={sankey} />}
                <p>
                  Fixed costs: {FIXED_COSTS_DEFINITION.toLowerCase()}. A category with both shows twice, as its fixed part and the part
                  that isn&apos;t; the Spending tab shows each category&apos;s whole total. Percentages are of {sankey.basisLabel.toLowerCase()}
                  {' '}(the larger of money in and money out), so none is over 100%.{' '}
                  <a href={toggleAll} className="font-semibold text-accent">{query.all ? 'Group small categories' : 'Show every category'}</a>
                </p>
              </div>
            )}
          </Card>
          <SummaryCard rows={filtered} csvHref={csvHref} net />
        </div>
      </>
    );
  }

  const all = groupTotals(rows, query.group, look);
  const slices = foldSlices(all, query.all).map((x) => ({ ...x, href: sliceHref(query, x) }));
  const total = all.reduce((sum, x) => sum + x.cents, 0);
  const leftOut = groupsLeftOut(rows, query.group, look);
  if (query.chart === 'bar') {
    const barSlices = foldSlices(all, false);
    const data = monthlyTotals(rows, query.group, look, barSlices.filter((x) => x.key !== OTHER_KEY), query.from, query.to);
    csv = [['Month', ...barSlices.map((x) => x.label)], ...data.map((d) => [d.month, ...barSlices.map((x) => (Number(d[x.key] ?? 0) / 100).toFixed(2))])];
    chart = <ReportBars data={data} series={barSlices.map((x) => ({ key: x.key, label: x.label, colorKey: x.colorKey }))} />;
  } else {
    csv = [[groupLabel, 'Amount', 'Percent'], ...all.map((x) => [x.label, (x.cents / 100).toFixed(2), total ? ((x.cents / total) * 100).toFixed(1) : '0'])];
    chart = <ReportPie slices={slices} total={total} showAllHref={toggleAll} showingAll={query.all} canShowAll={all.length > 8} />;
  }
  const summaryTotal = query.tab === 'income' ? summarizeReport(rows).income : summarizeReport(rows).spending;
  return (
    <>
      {toolbar}
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_18rem]">
        <Card className="min-w-0">
          <ChartHeader query={query} csvName={`tally-${query.tab}-${query.from}-to-${query.to}.csv`} csv={csv} />
          {chart}
          {leftOut.length > 0 && (
            <p className="mt-3 text-xs text-muted">
              Not in the chart, because {query.tab === 'income' ? 'more went back out than came in' : 'more was refunded than spent'}:{' '}
              {leftOut.map((x) => `${x.emoji} ${x.label} ${money(x.cents)}`).join(', ')}. With {leftOut.length === 1 ? 'it' : 'them'}, the total is{' '}
              <span className="num font-semibold text-ink">{money(summaryTotal)}</span>, as in Summary.
            </p>
          )}
        </Card>
        <SummaryCard rows={rows} csvHref={csvHref} />
      </div>
    </>
  );
}
