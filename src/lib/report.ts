import type { Area } from '@/db/schema';
import { AREA_LABELS, money, shortDate } from './format';
import { addDays, isIsoDay, monthPeriod, shiftMonth } from './periods';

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

const AREA_KEYS = Object.keys(AREA_LABELS) as Area[];
const ids = (v: string | undefined) => (v ?? '').split(',').filter((x) => x.trim() !== '').map(Number).filter((n) => Number.isInteger(n) && n >= 0);

/** The same day `by` years away; Feb 29 becomes Feb 28 in a year without one. */
function addYears(iso: string, by: number): string {
  const y = Number(iso.slice(0, 4)) + by;
  const day = isIsoDay(`${y}${iso.slice(4)}`) ? iso.slice(8) : '28';
  return `${y}${iso.slice(4, 8)}${day}`;
}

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
      // A true trailing year, the day after this date last year through today (Dec 18, 2025 – Dec 17,
      // 2026). It used to start on the 1st of the month 11 months back, which in December was just
      // "This year" (QA 2026-12-18).
      return { from: addDays(addYears(today, -1), 1), to: today };
    case 'last_year':
      return { from: `${year - 1}-01-01`, to: `${year - 1}-12-31` };
    case 'custom': {
      let a = isIsoDay(from) ? from : `${year}-01-01`;
      let b = isIsoDay(to) ? to : today;
      if (a > b) [a, b] = [b, a];
      return { from: a, to: b };
    }
    default:
      return { from: `${year}-01-01`, to: today };
  }
}

/** A range's dates as the page shows them: "Dec 18, 2025 – Dec 17, 2026". */
export const rangeLabel = ({ from, to }: { from: string; to: string }) => `${shortDate(from)}, ${from.slice(0, 4)} – ${shortDate(to)}, ${to.slice(0, 4)}`;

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

/**
 * Reports' "Clear filters": the view without its account, category and area filters, "From report"
 * choice, grouping and "Show every category", keeping its tab, chart and dates (QA 2026-12-18 B2: it
 * used to put a custom range back to This year too; the dates change only from the dates menu).
 * Null when there's nothing to clear.
 */
export function clearFiltersHref(q: ReportQuery): string | null {
  const cleared: ReportQuery = { ...q, accounts: [], categories: [], areas: [], noReport: false, all: false, group: 'category' };
  const href = reportQueryString(cleared);
  return href === reportQueryString(q) ? null : `/reports${href}`;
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

/** Every group's signed total (refunds and give-backs can make it negative), largest first. */
function signedGroups(rows: ReportTxn[], group: ReportGroup, look: Lookup): Slice[] {
  const map = new Map<string, Slice>();
  for (const r of rows) {
    const k = keyOf(r, group, look);
    const s = map.get(k.key) ?? { ...k, cents: 0 };
    s.cents += r.cents;
    map.set(k.key, s);
  }
  return [...map.values()].sort((a, b) => b.cents - a.cents || a.label.localeCompare(b.label));
}

/** Totals per group, largest first. Groups that net to zero or less (all refunds) are dropped: see groupsLeftOut. */
export function groupTotals(rows: ReportTxn[], group: ReportGroup, look: Lookup): Slice[] {
  return signedGroups(rows, group, look).filter((s) => s.cents > 0);
}

/**
 * The groups groupTotals leaves out because they net the other way (more refunded than spent on the
 * Spending tab, more paid back than received on the Income tab), most negative first. A chart's total
 * plus these equals the Summary's (QA 2026-12-18).
 */
export function groupsLeftOut(rows: ReportTxn[], group: ReportGroup, look: Lookup): Slice[] {
  return signedGroups(rows, group, look).filter((s) => s.cents < 0).reverse();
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
/** A category that netted the other way (more refunded than spent, or income that went back out). */
export type SankeyReversal = { label: string; emoji: string; cents: number; side: 'income' | 'spending' };
export type SankeyData = {
  nodes: SankeyNode[];
  links: { source: number; target: number; value: number }[];
  /** What every percentage is of: the middle bar, the larger of money in and money out, so no share passes 100%. */
  basis: number;
  /** The middle bar's name ("Total income", "Total spending", "Money in" or "Money out"). */
  basisLabel: string;
  /** The Summary's totals (summarizeReport), which the chart adds up to. */
  income: number;
  spending: number;
  net: number;
  /** Categories drawn on the other side, so the chart's net equals the Summary's. */
  reversed: SankeyReversal[];
  /** A sentence over the chart when more went out than came in (null otherwise). */
  note: string | null;
};

const SPEND_GROUP_LABEL: Record<Area, string> = {
  personal: 'Personal spending',
  rental: 'Business investment costs',
  business: 'Business expenses',
  job: 'Job expenses',
  card_benefit: 'Card fees',
};

export const SHORTFALL_LABEL = 'Spent more than came in';

/**
 * Income by category → the middle bar → net income / fixed costs / other spending by area → categories.
 * Fixed costs follow the one definition in fixed-costs.ts (already applied to each row's `fixedCost`
 * by countedTransactions).
 *
 * It adds up to the Summary to the cent (QA 2026-12-18): a spending category with more refunded than
 * spent is money in, so it's drawn on the left ("Groceries (refunds)"); an income category that went
 * back out on balance is drawn on the right ("… (paid back)"); and spending above all that came in is
 * one honest "Spent more than came in" bar, equal to the Summary's net. The middle bar is the larger
 * side and every percentage is of it, so none passes 100%. It's called "Total income" only when it
 * is exactly the Summary's income (and "Total spending" only when it is exactly the Summary's spending).
 */
export function sankeyData(rows: ReportTxn[], look: Lookup, showAll: boolean, keep = 6): SankeyData {
  const nodes: SankeyNode[] = [];
  const links: SankeyData['links'] = [];
  const add = (n: SankeyNode) => nodes.push(n) - 1;
  const sum = (xs: { cents: number }[]) => xs.reduce((s, x) => s + x.cents, 0);
  const { income, spending, net } = summarizeReport(rows);

  const incomeAll = signedGroups(rows.filter((r) => r.kind === 'income'), 'category', look);
  const incomeSlices = foldSlices(incomeAll.filter((s) => s.cents > 0), showAll, keep);
  const paidBack = incomeAll.filter((s) => s.cents < 0).map((s) => ({ ...s, cents: -s.cents }));

  const spendRows = rows.filter((r) => r.kind === 'expense');
  const buckets: { name: string; colorKey: string; rows: ReportTxn[] }[] = [
    { name: 'Fixed costs', colorKey: 'area:fixed', rows: spendRows.filter((r) => r.fixedCost) },
    ...AREA_KEYS.map((a) => ({ name: SPEND_GROUP_LABEL[a], colorKey: `area:${a}`, rows: spendRows.filter((r) => !r.fixedCost && r.area === a) })),
  ];
  const refundsByKey = new Map<string, Slice>();
  const groups = buckets
    .map((b) => {
      const all = signedGroups(b.rows, 'category', look);
      for (const s of all.filter((x) => x.cents < 0)) {
        const r = refundsByKey.get(s.key) ?? { ...s, cents: 0 };
        r.cents -= s.cents;
        refundsByKey.set(s.key, r);
      }
      return { ...b, slices: foldSlices(all.filter((x) => x.cents > 0), showAll, keep) };
    })
    .map((b) => ({ ...b, cents: sum(b.slices) }))
    .filter((b) => b.cents > 0);
  const refunds = [...refundsByKey.values()].filter((s) => s.cents > 0).sort((a, b) => b.cents - a.cents || a.label.localeCompare(b.label));

  const moneyIn = sum(incomeSlices) + sum(refunds);
  const moneyOut = sum(groups) + sum(paidBack);
  const middle = Math.max(moneyIn, moneyOut);
  const reversed: SankeyReversal[] = [
    ...refunds.map((s) => ({ label: s.label, emoji: s.emoji, cents: s.cents, side: 'spending' as const })),
    ...paidBack.map((s) => ({ label: s.label, emoji: s.emoji, cents: s.cents, side: 'income' as const })),
  ];
  const basisLabel =
    moneyIn >= moneyOut ? (moneyIn === income && !reversed.length ? 'Total income' : 'Money in') : moneyOut === spending && !reversed.length ? 'Total spending' : 'Money out';
  const note =
    net >= 0
      ? null
      : income <= 0
        ? `No income in these dates: all ${money(spending)} of spending came from savings or credit.`
        : `${money(-net)} more was spent than came in (“${SHORTFALL_LABEL}” on the left), paid from savings or credit.`;
  const base = { basis: middle, basisLabel, income, spending, net, reversed, note };
  if (middle === 0) return { nodes, links, ...base };

  const total = add({ name: basisLabel, cents: middle, colorKey: 'area:total', column: 1 });
  for (const s of incomeSlices) links.push({ source: add({ name: s.label, emoji: s.emoji, cents: s.cents, colorKey: s.colorKey, column: 0 }), target: total, value: s.cents });
  for (const s of refunds) links.push({ source: add({ name: `${s.label} (refunds)`, emoji: s.emoji, cents: s.cents, colorKey: s.colorKey, column: 0 }), target: total, value: s.cents });
  if (moneyOut > moneyIn) links.push({ source: add({ name: SHORTFALL_LABEL, emoji: '🏦', cents: moneyOut - moneyIn, colorKey: OTHER_KEY, column: 0 }), target: total, value: moneyOut - moneyIn });
  if (moneyIn > moneyOut) links.push({ source: total, target: add({ name: 'Net income', emoji: '💚', cents: moneyIn - moneyOut, colorKey: 'area:net', column: 2 }), value: moneyIn - moneyOut });
  // A category with fixed and not-fixed costs shows under both "Fixed costs" and its area: say which
  // part each one is, so two nodes with the same name never show different amounts (QA finding 12).
  const seen = new Map<string, number>();
  for (const g of groups) for (const s of g.slices) if (s.key !== OTHER_KEY) seen.set(s.key, (seen.get(s.key) ?? 0) + 1);
  const sliceName = (g: (typeof groups)[number], s: Slice) =>
    (seen.get(s.key) ?? 0) > 1 ? `${s.label} (${g.colorKey === 'area:fixed' ? 'fixed part' : 'not fixed'})` : s.label;
  for (const g of groups) {
    const gi = add({ name: g.name, cents: g.cents, colorKey: g.colorKey, column: 2 });
    links.push({ source: total, target: gi, value: g.cents });
    for (const s of g.slices) links.push({ source: gi, target: add({ name: sliceName(g, s), emoji: s.emoji, cents: s.cents, colorKey: s.colorKey, column: 3 }), value: s.cents });
  }
  for (const s of paidBack) links.push({ source: total, target: add({ name: `${s.label} (paid back)`, emoji: s.emoji, cents: s.cents, colorKey: s.colorKey, column: 2 }), value: s.cents });
  return { nodes, links, ...base };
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

/**
 * Where a tap on a pie slice goes (QA 2026-12-18): the view's detail page narrowed to that category,
 * area or account, every other filter kept; a merchant opens Transactions searched for it in the
 * view's dates. Null for "Everything else" and "Needs a category", which no filter can pick out.
 */
export function sliceHref(q: ReportQuery, slice: Pick<Slice, 'key' | 'label'>): string | null {
  const kind: ReportKind = q.tab === 'income' ? 'income' : 'expense';
  const [type, rest = ''] = slice.key.split(/:(.*)/s);
  if (type === 'c' && /^\d+$/.test(rest)) return reportDetailHref({ ...q, categories: [Number(rest)] }, kind);
  if (type === 'area' && (AREA_KEYS as string[]).includes(rest)) return reportDetailHref({ ...q, areas: [rest as Area] }, kind);
  if (type === 'a' && /^\d+$/.test(rest)) return reportDetailHref({ ...q, accounts: [Number(rest)] }, kind);
  if (type === 'm') return `/transactions?${new URLSearchParams({ q: slice.label, from: q.from, to: q.to, view: kind })}`;
  return null;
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
