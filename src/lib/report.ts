import type { Area } from '@/db/schema';
import { AREA_LABELS } from './format';
import { monthPeriod, shiftMonth } from './periods';

/**
 * Reports: one transaction-level row per thing Cash flow counts, under the same rules as flows()
 * (transfers, hidden accounts and transactions left out are not here; uncategorized money counts by
 * its sign; mortgage payments and income-tab deposits Tally estimates are included, labelled).
 */
export type ReportTxn = {
  /** The transaction's id; null for an estimate. */
  id: number | null;
  date: string;
  kind: 'income' | 'expense';
  area: Area;
  categoryId: number | null;
  /** 0 for a deposit from the Income tab (no account). */
  accountId: number;
  merchant: string;
  description: string;
  recurring: boolean;
  fixedCost: boolean;
  source: 'plaid' | 'report' | 'statement' | 'manual' | 'estimate';
  /** Positive: income received, or money spent (refunds are negative). */
  cents: number;
  /** For an estimate: the mortgage it comes from (Mortgages tab). */
  fromMortgage?: string;
  /** For an estimate: the income source it comes from (Income tab). */
  fromIncome?: string;
  /** Set when this is one part of a transaction split by a receipt. */
  splitId?: number;
};

export const REPORT_TABS = ['cashflow', 'spending', 'income'] as const;
export type ReportTab = (typeof REPORT_TABS)[number];
export const REPORT_RANGES = [
  { key: 'this_month', label: 'This month' },
  { key: 'last_month', label: 'Last month' },
  { key: 'last_12', label: 'Last 12 months' },
  { key: 'this_year', label: 'This year' },
  { key: 'last_year', label: 'Last year' },
  { key: 'custom', label: 'Custom' },
] as const;
export type ReportRange = (typeof REPORT_RANGES)[number]['key'];
export const REPORT_CHARTS = { cashflow: ['sankey', 'bar'], spending: ['pie', 'bar'], income: ['pie', 'bar'] } as const;
export type ReportChart = 'sankey' | 'bar' | 'pie';
export const REPORT_GROUPS = [
  { key: 'category', label: 'By category' },
  { key: 'area', label: 'By group (area)' },
  { key: 'merchant', label: 'By merchant' },
  { key: 'account', label: 'By account' },
] as const;
export type ReportGroup = (typeof REPORT_GROUPS)[number]['key'];

export type ReportQuery = {
  tab: ReportTab;
  range: ReportRange;
  from: string;
  to: string;
  chart: ReportChart;
  group: ReportGroup;
  accounts: number[];
  categories: number[];
  areas: Area[];
  /** Leave out transactions filled in from a report. */
  noReport: boolean;
  /** Show every slice instead of folding the small ones into "Everything else". */
  all: boolean;
};

const ISO = /^\d{4}-\d{2}-\d{2}$/;
const AREA_KEYS = Object.keys(AREA_LABELS) as Area[];
const ids = (v: string | undefined) => (v ?? '').split(',').filter((x) => x.trim() !== '').map(Number).filter((n) => Number.isInteger(n) && n >= 0);

export function rangeDates(range: ReportRange, today: string, from?: string, to?: string): { from: string; to: string } {
  const year = Number(today.slice(0, 4));
  switch (range) {
    case 'this_month':
      return { from: `${today.slice(0, 7)}-01`, to: today };
    case 'last_month': {
      const p = monthPeriod(shiftMonth(today.slice(0, 7), -1));
      return { from: p.from, to: p.to };
    }
    case 'last_12':
      return { from: `${shiftMonth(today.slice(0, 7), -11)}-01`, to: today };
    case 'last_year':
      return { from: `${year - 1}-01-01`, to: `${year - 1}-12-31` };
    case 'custom': {
      let a = ISO.test(from ?? '') ? from! : `${year}-01-01`;
      let b = ISO.test(to ?? '') ? to! : today;
      if (a > b) [a, b] = [b, a];
      return { from: a, to: b };
    }
    default:
      return { from: `${year}-01-01`, to: today };
  }
}

export function parseReportQuery(p: Record<string, string | undefined>, today: string): ReportQuery {
  const tab = (REPORT_TABS as readonly string[]).includes(p.tab ?? '') ? (p.tab as ReportTab) : 'cashflow';
  const range = REPORT_RANGES.some((r) => r.key === p.range) ? (p.range as ReportRange) : 'this_year';
  const charts = REPORT_CHARTS[tab] as readonly string[];
  const chart = (charts.includes(p.chart ?? '') ? p.chart : charts[0]) as ReportChart;
  const group = REPORT_GROUPS.some((g) => g.key === p.group) ? (p.group as ReportGroup) : 'category';
  return {
    tab,
    range,
    ...rangeDates(range, today, p.from, p.to),
    chart,
    group,
    accounts: ids(p.acc),
    categories: ids(p.cat),
    areas: (p.area ?? '').split(',').filter((a): a is Area => (AREA_KEYS as string[]).includes(a)),
    noReport: p.src === 'noreport',
    all: p.all === '1',
  };
}

/** The query string for a report view; defaults are left out so links stay short. */
export function reportQueryString(q: ReportQuery, change: Partial<ReportQuery> = {}): string {
  const v = { ...q, ...change };
  const s = new URLSearchParams();
  if (v.tab !== 'cashflow') s.set('tab', v.tab);
  if (v.range !== 'this_year') s.set('range', v.range);
  if (v.range === 'custom') {
    s.set('from', v.from);
    s.set('to', v.to);
  }
  if (v.chart !== REPORT_CHARTS[v.tab][0]) s.set('chart', v.chart);
  if (v.group !== 'category') s.set('group', v.group);
  if (v.accounts.length) s.set('acc', v.accounts.join(','));
  if (v.categories.length) s.set('cat', v.categories.join(','));
  if (v.areas.length) s.set('area', v.areas.join(','));
  if (v.noReport) s.set('src', 'noreport');
  if (v.all) s.set('all', '1');
  const out = s.toString();
  return out ? `?${out}` : '';
}

export const activeFilterCount = (q: ReportQuery) =>
  Number(q.accounts.length > 0) + Number(q.categories.length > 0) + Number(q.areas.length > 0) + Number(q.noReport);

/** The rows a view covers: its filters, then its tab (Spending: money out; Income: money in). */
export function filterReport(rows: ReportTxn[], q: Pick<ReportQuery, 'accounts' | 'categories' | 'areas' | 'noReport'>, tab?: ReportTab) {
  return rows.filter(
    (r) =>
      (!q.accounts.length || q.accounts.includes(r.accountId)) &&
      (!q.categories.length || (r.categoryId !== null && q.categories.includes(r.categoryId))) &&
      (!q.areas.length || q.areas.includes(r.area)) &&
      (!q.noReport || r.source !== 'report') &&
      (tab === undefined || tab === 'cashflow' || r.kind === (tab === 'spending' ? 'expense' : 'income')),
  );
}

export type Lookup = {
  category: (id: number) => { name: string; emoji: string } | undefined;
  account: (id: number) => string | undefined;
};

export type Slice = { key: string; label: string; emoji: string; cents: number; colorKey: string };

export const UNCATEGORIZED = { name: 'Needs a category', emoji: '❔' };

function keyOf(r: ReportTxn, group: ReportGroup, look: Lookup): Omit<Slice, 'cents'> {
  switch (group) {
    case 'area':
      return { key: `area:${r.area}`, label: AREA_LABELS[r.area], emoji: AREA_EMOJI[r.area], colorKey: `area:${r.area}` };
    case 'merchant': {
      const name = r.merchant || r.description || 'Unknown';
      return { key: `m:${name.toLowerCase()}`, label: name, emoji: r.source === 'estimate' ? '🧮' : '🏪', colorKey: `m:${name.toLowerCase()}` };
    }
    case 'account':
      return {
        key: `a:${r.accountId}`,
        label: r.accountId === 0 ? 'Income tab (estimated)' : (look.account(r.accountId) ?? 'Account'),
        emoji: r.accountId === 0 ? '🧮' : '🏦',
        colorKey: `a:${r.accountId}`,
      };
    default: {
      const c = r.categoryId === null ? UNCATEGORIZED : (look.category(r.categoryId) ?? UNCATEGORIZED);
      return { key: `c:${r.categoryId ?? 'none'}`, label: c.name, emoji: c.emoji, colorKey: `c:${r.categoryId ?? 'none'}` };
    }
  }
}

export const AREA_EMOJI: Record<Area, string> = { personal: '🙂', job: '💼', rental: '🏘️', business: '🧾', card_benefit: '💳' };

/** Totals per group, largest first. Groups that net to zero or less (all refunds) are dropped. */
export function groupTotals(rows: ReportTxn[], group: ReportGroup, look: Lookup): Slice[] {
  const map = new Map<string, Slice>();
  for (const r of rows) {
    const k = keyOf(r, group, look);
    const s = map.get(k.key) ?? { ...k, cents: 0 };
    s.cents += r.cents;
    map.set(k.key, s);
  }
  return [...map.values()].filter((s) => s.cents > 0).sort((a, b) => b.cents - a.cents || a.label.localeCompare(b.label));
}

export const OTHER_KEY = 'other';

/** The largest `keep` slices and "Everything else" for the rest (unless showing all). */
export function foldSlices(slices: Slice[], showAll: boolean, keep = 7): Slice[] {
  if (showAll || slices.length <= keep + 1) return slices;
  const rest = slices.slice(keep);
  return [
    ...slices.slice(0, keep),
    { key: OTHER_KEY, label: 'Everything else', emoji: '📦', cents: rest.reduce((s, x) => s + x.cents, 0), colorKey: OTHER_KEY },
  ];
}

export const SERIES_COUNT = 8;
/** Areas take the first five slots; the Sankey's own nodes take the others. */
const SPECIAL_SLOTS: Record<string, number> = { total: 2, net: 5, fixed: 6 };

/**
 * A color slot per thing, the same in every chart: categories and accounts by id, areas by name,
 * merchants by a hash of the name. "Everything else" is gray.
 */
export function colorSlot(colorKey: string): number | null {
  if (colorKey === OTHER_KEY) return null;
  const [kind, rest = ''] = colorKey.split(':');
  if (kind === 'area') return SPECIAL_SLOTS[rest] ?? AREA_KEYS.indexOf(rest as Area);
  const n = Number(rest);
  if (Number.isInteger(n)) return ((n % SERIES_COUNT) + SERIES_COUNT) % SERIES_COUNT;
  let h = 0;
  for (const ch of rest) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return h % SERIES_COUNT;
}

const slotVar = (slot: number | null) => (slot === null ? 'var(--series-other)' : `var(--series-${slot + 1})`);
export const colorVar = (colorKey: string) => slotVar(colorSlot(colorKey));

/**
 * Colors for the things shown together in one chart: each keeps its own slot when it can, and the
 * smaller of two that share a slot moves to the next free one, so no two neighbors look alike.
 * Past eight, slots repeat in order.
 */
export function assignColors<T extends { colorKey: string }>(items: T[]): (T & { color: string })[] {
  const taken = new Set<number>();
  return items.map((item) => {
    let slot = colorSlot(item.colorKey);
    if (slot !== null && taken.size < SERIES_COUNT) {
      while (taken.has(slot)) slot = (slot + 1) % SERIES_COUNT;
      taken.add(slot);
    }
    return { ...item, color: slotVar(slot) };
  });
}

export type ReportSummary = {
  count: number;
  /** Signed: income positive, spending negative. */
  largest: number;
  average: number;
  income: number;
  spending: number;
  net: number;
  savingsRate: number | null;
  first: string | null;
  last: string | null;
};

export const signedCents = (r: Pick<ReportTxn, 'kind' | 'cents'>) => (r.kind === 'income' ? r.cents : -r.cents);

export function summarizeReport(rows: ReportTxn[]): ReportSummary {
  let income = 0;
  let spending = 0;
  let largest = 0;
  let first: string | null = null;
  let last: string | null = null;
  for (const r of rows) {
    if (r.kind === 'income') income += r.cents;
    else spending += r.cents;
    const v = signedCents(r);
    if (Math.abs(v) > Math.abs(largest)) largest = v;
    if (!first || r.date < first) first = r.date;
    if (!last || r.date > last) last = r.date;
  }
  return {
    count: rows.length,
    largest,
    average: rows.length ? Math.round((income - spending) / rows.length) : 0,
    income,
    spending,
    net: income - spending,
    savingsRate: income > 0 ? (income - spending) / income : null,
    first,
    last,
  };
}

/** Each month from `from` to `to`, with totals per slice key (the folded slices). */
export function monthlyTotals(rows: ReportTxn[], group: ReportGroup, look: Lookup, slices: Slice[], from: string, to: string) {
  const keys = new Set(slices.map((s) => s.key));
  const months: string[] = [];
  for (let m = from.slice(0, 7); m <= to.slice(0, 7); m = shiftMonth(m, 1)) months.push(m);
  const data = months.map((month) => ({ month }) as { month: string; [k: string]: number | string });
  const at = new Map(data.map((d) => [d.month, d]));
  for (const r of rows) {
    const d = at.get(r.date.slice(0, 7));
    if (!d) continue;
    const k = keyOf(r, group, look).key;
    const key = keys.has(k) ? k : OTHER_KEY;
    d[key] = Number(d[key] ?? 0) + r.cents;
  }
  // Bars don't go below zero: a month of refunds shows nothing.
  for (const d of data) for (const k of Object.keys(d)) if (k !== 'month' && Number(d[k]) < 0) d[k] = 0;
  return data;
}

export type SankeyNode = { name: string; emoji?: string; cents: number; colorKey: string; column: number };
export type SankeyData = { nodes: SankeyNode[]; links: { source: number; target: number; value: number }[]; basis: number };

const SPEND_GROUP_LABEL: Record<Area, string> = {
  personal: 'Personal spending',
  rental: 'Business investment costs',
  business: 'Business expenses',
  job: 'Job expenses',
  card_benefit: 'Card fees',
};

/**
 * Income by category → total income → saved / fixed costs / other spending by area → categories.
 * Fixed costs are what you marked as fixed (and mortgage payments Tally estimates). Percentages are
 * of total income (of spending when there's no income).
 */
export function sankeyData(rows: ReportTxn[], look: Lookup, showAll: boolean, keep = 6): SankeyData {
  const nodes: SankeyNode[] = [];
  const links: SankeyData['links'] = [];
  const add = (n: SankeyNode) => nodes.push(n) - 1;

  const incomeSlices = foldSlices(groupTotals(rows.filter((r) => r.kind === 'income'), 'category', look), showAll, keep);
  const income = incomeSlices.reduce((s, x) => s + x.cents, 0);
  const spendRows = rows.filter((r) => r.kind === 'expense');
  const buckets: { name: string; colorKey: string; rows: ReportTxn[] }[] = [
    { name: 'Fixed costs', colorKey: 'area:fixed', rows: spendRows.filter((r) => r.fixedCost) },
    ...AREA_KEYS.map((a) => ({ name: SPEND_GROUP_LABEL[a], colorKey: `area:${a}`, rows: spendRows.filter((r) => !r.fixedCost && r.area === a) })),
  ];
  const groups = buckets
    .map((b) => ({ ...b, slices: foldSlices(groupTotals(b.rows, 'category', look), showAll, keep) }))
    .map((b) => ({ ...b, cents: b.slices.reduce((s, x) => s + x.cents, 0) }))
    .filter((b) => b.cents > 0);
  const spending = groups.reduce((s, g) => s + g.cents, 0);

  const total = add({ name: 'Total income', cents: Math.max(income, spending), colorKey: 'area:total', column: 1 });
  for (const s of incomeSlices) links.push({ source: add({ name: s.label, emoji: s.emoji, cents: s.cents, colorKey: s.colorKey, column: 0 }), target: total, value: s.cents });
  if (spending > income) links.push({ source: add({ name: 'From savings', emoji: '🏦', cents: spending - income, colorKey: OTHER_KEY, column: 0 }), target: total, value: spending - income });
  if (income > spending) links.push({ source: total, target: add({ name: 'Net income', emoji: '💚', cents: income - spending, colorKey: 'area:net', column: 2 }), value: income - spending });
  for (const g of groups) {
    const gi = add({ name: g.name, cents: g.cents, colorKey: g.colorKey, column: 2 });
    links.push({ source: total, target: gi, value: g.cents });
    for (const s of g.slices) links.push({ source: gi, target: add({ name: s.label, emoji: s.emoji, cents: s.cents, colorKey: s.colorKey, column: 3 }), value: s.cents });
  }
  return { nodes, links, basis: income || spending };
}

const csvCell = (v: string | number | boolean) => {
  const s = String(v);
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
export const toCsv = (rows: (string | number | boolean)[][]) => rows.map((r) => r.map(csvCell).join(',')).join('\r\n') + '\r\n';

export function reportCsv(rows: ReportTxn[], look: Lookup & { categoryLabel: (id: number) => string }) {
  const sorted = [...rows].sort((a, b) => b.date.localeCompare(a.date));
  return toCsv([
    ['Date', 'Merchant', 'Description', 'Category', 'Area', 'Account', 'Amount', 'Recurring', 'Fixed cost', 'Source'],
    ...sorted.map((r) => [
      r.date,
      r.merchant,
      r.description,
      r.categoryId === null ? UNCATEGORIZED.name : look.categoryLabel(r.categoryId),
      AREA_LABELS[r.area],
      r.accountId === 0 ? 'Income tab (estimated)' : (look.account(r.accountId) ?? ''),
      (signedCents(r) / 100).toFixed(2),
      r.recurring ? 'yes' : '',
      r.fixedCost ? 'yes' : '',
      r.source === 'report' ? 'From report' : r.source === 'statement' ? 'From statement' : r.source === 'manual' ? 'Added by hand' : r.source === 'estimate' ? 'Estimated' : 'Bank',
    ]),
  ]);
}

/** What a Cash flow tile drills into: the money in or the money out of a view. */
export type ReportKind = ReportTxn['kind'];
export const parseReportKind = (v: string | undefined): ReportKind | null => (v === 'income' || v === 'expense' ? v : null);

/** A view's query string with `kind` added (`?kind=…&…`), every filter kept. */
export function reportKindQuery(q: ReportQuery, kind: ReportKind): string {
  const s = new URLSearchParams({ kind });
  // reportQueryString starts with '?'; URLSearchParams reads past it, so the first filter isn't lost.
  for (const [k, v] of new URLSearchParams(reportQueryString(q))) s.set(k, v);
  return `?${s}`;
}

/** The detail page for a Cash flow tile, carrying every filter of the view it came from. */
export const reportDetailHref = (q: ReportQuery, kind: ReportKind) => `/reports/detail${reportKindQuery(q, kind)}`;

/**
 * The rows behind a Cash flow tile (the view's filtered rows, one kind), newest first: bank and
 * report transactions apart from what Tally estimates. `total` equals the tile.
 */
export function reportDetail(rows: ReportTxn[], kind: ReportKind) {
  const mine = rows.filter((r) => r.kind === kind).sort((a, b) => b.date.localeCompare(a.date) || b.cents - a.cents);
  const sum = (xs: ReportTxn[]) => xs.reduce((s, r) => s + r.cents, 0);
  const actual = mine.filter((r) => r.source !== 'estimate');
  const estimated = mine.filter((r) => r.source === 'estimate');
  return { rows: mine, actual, estimated, actualTotal: sum(actual), estimatedTotal: sum(estimated), total: sum(mine) };
}
