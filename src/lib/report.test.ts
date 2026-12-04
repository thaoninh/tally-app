import { describe, expect, it } from 'vitest';
import {
  assignColors,
  colorSlot,
  filterReport,
  foldSlices,
  groupTotals,
  monthlyTotals,
  parseReportKind,
  parseReportQuery,
  reportCsv,
  reportDetail,
  reportDetailHref,
  reportKindQuery,
  reportQueryString,
  sankeyData,
  summarizeReport,
  type Lookup,
  type ReportTxn,
} from './report';

const look: Lookup = {
  category: (id) => ({ 1: { name: 'Paycheck', emoji: '💼' }, 2: { name: 'Groceries', emoji: '🛒' }, 3: { name: 'Mortgage & rent', emoji: '🏠' }, 4: { name: 'Shopping', emoji: '🛍️' } })[id],
  account: (id) => ({ 1: 'Checking', 2: 'Amex' })[id],
};
let n = 0;
const t = (p: Partial<ReportTxn>): ReportTxn => ({
  id: (n += 1),
  date: '2026-03-05',
  kind: 'expense',
  area: 'personal',
  categoryId: null,
  accountId: 1,
  merchant: 'Store',
  description: 'STORE',
  recurring: false,
  fixedCost: false,
  source: 'plaid',
  cents: 1000,
  ...p,
});

const rows = [
  t({ kind: 'income', area: 'job', categoryId: 1, cents: 500000, merchant: 'Acme' }),
  t({ categoryId: 3, cents: 200000, fixedCost: true, date: '2026-04-01' }),
  t({ categoryId: 2, cents: 30000, merchant: 'HEB', source: 'report', accountId: 2 }),
  t({ categoryId: 2, cents: -5000, merchant: 'HEB' }), // a refund
  t({ categoryId: 4, cents: 20000, merchant: 'Target' }),
  t({ categoryId: null, cents: 1500, merchant: 'Odd' }),
];

describe('report views', () => {
  it('reads and writes the query, leaving defaults out', () => {
    const q = parseReportQuery({ tab: 'spending', chart: 'bar', acc: '2,x', area: 'job,nope', src: 'noreport' }, '2026-11-19');
    expect(q).toMatchObject({ tab: 'spending', chart: 'bar', range: 'this_year', from: '2026-01-01', to: '2026-11-19', accounts: [2], areas: ['job'], noReport: true });
    expect(reportQueryString(q)).toBe('?tab=spending&chart=bar&acc=2&area=job&src=noreport');
    expect(reportQueryString(parseReportQuery({}, '2026-11-19'))).toBe('');
    expect(parseReportQuery({ range: 'last_month' }, '2026-01-10')).toMatchObject({ from: '2025-12-01', to: '2025-12-31' });
    expect(parseReportQuery({ range: 'custom', from: '2026-05-01', to: '2026-02-01' }, '2026-11-19')).toMatchObject({ from: '2026-02-01', to: '2026-05-01' });
    expect(parseReportQuery({ tab: 'income', chart: 'sankey' }, '2026-11-19').chart).toBe('pie');
  });

  it('filters by tab, account and source', () => {
    const none = { accounts: [], categories: [], areas: [], noReport: false };
    expect(filterReport(rows, none, 'income')).toHaveLength(1);
    expect(filterReport(rows, none, 'spending')).toHaveLength(5);
    expect(filterReport(rows, { ...none, noReport: true }, 'spending')).toHaveLength(4);
    expect(filterReport(rows, { ...none, accounts: [2] })).toHaveLength(1);
    expect(filterReport(rows, { ...none, categories: [2] })).toHaveLength(2);
  });

  it('groups with refunds netted, and folds small slices', () => {
    const spend = rows.filter((r) => r.kind === 'expense');
    const byCat = groupTotals(spend, 'category', look);
    expect(byCat.map((s) => [s.label, s.cents])).toEqual([
      ['Mortgage & rent', 200000],
      ['Groceries', 25000],
      ['Shopping', 20000],
      ['Needs a category', 1500],
    ]);
    expect(groupTotals(spend, 'merchant', look)[0]!.label).toBe('Store');
    expect(groupTotals(spend, 'account', look).map((s) => s.label)).toEqual(['Checking', 'Amex']);
    const folded = foldSlices(byCat, false, 2);
    expect(folded.map((s) => [s.label, s.cents])).toEqual([
      ['Mortgage & rent', 200000],
      ['Groceries', 25000],
      ['Everything else', 21500],
    ]);
    expect(foldSlices(byCat, true, 2)).toHaveLength(4);
    // Colors follow the category, whatever its rank.
    expect(colorSlot('c:2')).toBe(colorSlot(byCat[1]!.colorKey));
    expect(colorSlot('other')).toBeNull();
    // Two that share a slot in one chart get different colors; the larger keeps its own.
    const colors = assignColors([{ colorKey: 'c:1' }, { colorKey: 'c:9' }, { colorKey: 'other' }]);
    expect(colors.map((c) => c.color)).toEqual(['var(--series-2)', 'var(--series-3)', 'var(--series-other)']);
  });

  it('summarizes like the summary card', () => {
    const s = summarizeReport(rows);
    expect(s).toMatchObject({ count: 6, income: 500000, spending: 246500, net: 253500, largest: 500000, first: '2026-03-05', last: '2026-04-01' });
    expect(s.average).toBe(Math.round(253500 / 6));
    expect(s.savingsRate).toBeCloseTo(0.507);
    expect(summarizeReport([])).toMatchObject({ count: 0, savingsRate: null, first: null });
  });

  it('builds the Sankey from income to fixed costs and spending groups to categories', () => {
    const { nodes, links, basis } = sankeyData(rows, look, false);
    expect(basis).toBe(500000);
    const name = (i: number) => nodes[i]!.name;
    const pairs = links.map((l) => [name(l.source), name(l.target), l.value]);
    expect(pairs).toEqual([
      ['Paycheck', 'Total income', 500000],
      ['Total income', 'Net income', 253500],
      ['Total income', 'Fixed costs', 200000],
      ['Fixed costs', 'Mortgage & rent', 200000],
      ['Total income', 'Personal spending', 46500],
      ['Personal spending', 'Groceries', 25000],
      ['Personal spending', 'Shopping', 20000],
      ['Personal spending', 'Needs a category', 1500],
    ]);
    // Spending more than came in: the difference comes from savings.
    const over = sankeyData([t({ kind: 'income', categoryId: 1, cents: 100 }), t({ categoryId: 2, cents: 300 })], look, false);
    expect(over.nodes.map((x) => x.name)).toContain('From savings');
    expect(over.nodes.map((x) => x.name)).not.toContain('Net income');
  });

  it('totals by month and writes the rows as CSV', () => {
    const spend = rows.filter((r) => r.kind === 'expense');
    const slices = foldSlices(groupTotals(spend, 'category', look), false, 1);
    const months = monthlyTotals(spend, 'category', look, slices, '2026-03-01', '2026-04-30');
    expect(months).toEqual([
      { month: '2026-03', other: 46500 },
      { month: '2026-04', 'c:3': 200000 },
    ]);
    const csv = reportCsv([t({ merchant: 'A, "B"', cents: 1234, source: 'report' })], { ...look, categoryLabel: () => 'x' });
    expect(csv.split('\r\n')[1]).toBe('2026-03-05,"A, ""B""",STORE,Needs a category,Personal,Checking,-12.34,,,From report');
  });

  describe('Cash flow tile details (bug #6)', () => {
    const today = '2026-11-19';
    const detailQuery = (href: string) => {
      const url = new URL(href, 'https://tally.test');
      return { path: url.pathname, params: Object.fromEntries(url.searchParams) };
    };

    it('keeps every filter in the tile link, the first one included', () => {
      const views = [
        { range: 'last_year' },
        { range: 'last_year', acc: '3' },
        { acc: '3,0' },
        { cat: '2' },
        { area: 'rental' },
        { src: 'noreport' },
        { range: 'custom', from: '2026-02-01', to: '2026-03-31', acc: '1', cat: '2,4', area: 'personal,job', src: 'noreport' },
        {},
      ];
      for (const view of views) {
        const q = parseReportQuery(view, today);
        for (const kind of ['income', 'expense'] as const) {
          const href = reportDetailHref(q, kind);
          expect(href).not.toContain('&?');
          expect(href).not.toMatch(/\?.*\?/);
          const { path, params } = detailQuery(href);
          expect(path).toBe('/reports/detail');
          expect(params.kind).toBe(kind);
          expect(Object.keys(params).some((k) => k.startsWith('?'))).toBe(false);
          // The detail page reads back the same view the tile showed.
          expect(parseReportQuery(params, today)).toEqual(q);
        }
      }
      expect(reportKindQuery(parseReportQuery({}, today), 'income')).toBe('?kind=income');
    });

    it('reads only income or expense as a kind', () => {
      expect(parseReportKind('income')).toBe('income');
      expect(parseReportKind('expense')).toBe('expense');
      for (const bad of [undefined, '', 'spending', 'INCOME', 'transfer']) expect(parseReportKind(bad)).toBeNull();
    });

    it('adds up to the tile, estimates listed apart', () => {
      const withEstimates = [
        ...rows,
        t({ id: null, kind: 'income', area: 'job', accountId: 0, source: 'estimate', cents: 300000, merchant: 'My paycheck (estimated)', fromIncome: 'My paycheck' }),
        t({ id: null, categoryId: 3, source: 'estimate', cents: 150000, fixedCost: true, merchant: 'Home (estimated)', fromMortgage: 'Home' }),
        t({ id: null, categoryId: 3, source: 'estimate', cents: 150000, fixedCost: true, merchant: 'Home (estimated)', fromMortgage: 'Home' }),
      ];
      const filters = [
        { accounts: [], categories: [], areas: [], noReport: false },
        { accounts: [1], categories: [], areas: [], noReport: false },
        { accounts: [], categories: [2, 3], areas: [], noReport: false },
        { accounts: [], categories: [], areas: ['job' as const], noReport: false },
        { accounts: [], categories: [], areas: [], noReport: true },
      ];
      for (const f of filters) {
        const filtered = filterReport(withEstimates, f);
        const tile = summarizeReport(filtered);
        const income = reportDetail(filtered, 'income');
        const expense = reportDetail(filtered, 'expense');
        expect(income.total).toBe(tile.income);
        expect(expense.total).toBe(tile.spending);
        for (const d of [income, expense]) {
          expect(d.actualTotal + d.estimatedTotal).toBe(d.total);
          expect(d.actual.length + d.estimated.length).toBe(d.rows.length);
          expect(d.estimated.every((r) => r.source === 'estimate')).toBe(true);
          expect(d.actual.some((r) => r.source === 'estimate')).toBe(false);
        }
        expect(income.rows.every((r) => r.kind === 'income')).toBe(true);
        expect(expense.rows.every((r) => r.kind === 'expense')).toBe(true);
      }
      const all = reportDetail(withEstimates, 'expense');
      expect(all.estimated).toHaveLength(2); // two estimates on the same day are both kept
      expect(all.rows.map((r) => r.date)).toEqual([...all.rows.map((r) => r.date)].sort().reverse());
    });
  });
});
