/** Groups holdings for the Investments page: by account, or by ticker across every account. */

export type GroupableHolding = {
  accountId: number;
  accountName: string;
  institutionName: string | null;
  securityId: number;
  ticker: string | null;
  name: string;
  isCash: boolean;
  quantity: number;
  price: number;
  valueCents: number;
  costBasisCents: number | null;
};

/** Gain counts only positions with a cost basis; cash never has a gain. */
function totals<T extends GroupableHolding>(rows: T[]) {
  const valueCents = rows.reduce((s, h) => s + h.valueCents, 0);
  const withCost = rows.filter((h) => h.costBasisCents !== null && !h.isCash);
  const costCents = withCost.reduce((s, h) => s + h.costBasisCents!, 0);
  const gainCents = withCost.length ? withCost.reduce((s, h) => s + h.valueCents, 0) - costCents : null;
  const missingCost = rows.some((h) => h.costBasisCents === null && !h.isCash) && withCost.length > 0;
  return { valueCents, costCents, gainCents, missingCost };
}

export type AccountGroup<T extends GroupableHolding> = ReturnType<typeof totals<T>> & {
  accountId: number;
  accountName: string;
  institutionName: string | null;
  holdings: T[];
};

export function groupByAccount<T extends GroupableHolding>(rows: T[]): AccountGroup<T>[] {
  const map = new Map<number, T[]>();
  for (const h of rows) map.set(h.accountId, [...(map.get(h.accountId) ?? []), h]);
  return [...map.values()]
    .map((list) => {
      const sorted = [...list].sort((a, b) => b.valueCents - a.valueCents);
      const first = sorted[0]!;
      return { accountId: first.accountId, accountName: first.accountName, institutionName: first.institutionName, holdings: sorted, ...totals(sorted) };
    })
    .sort((a, b) => b.valueCents - a.valueCents);
}

/** The same security in two accounts shares a ticker; without one, its name (cash with neither is one "Cash" line). */
export function tickerKey(h: Pick<GroupableHolding, 'ticker' | 'name' | 'isCash'>): string {
  const ticker = h.ticker?.trim().toUpperCase();
  if (ticker) return ticker;
  if (h.isCash) return 'CASH';
  return `name:${h.name.trim().toLowerCase()}`;
}

/** The holding detail page for a ticker key (see tickerKey). `from` is the account to go back to. */
export function holdingHref(key: string, from?: number | null): string {
  const base = `/investments/holding/${encodeURIComponent(key)}`;
  return from ? `${base}?from=${from}` : base;
}

/** Whether a holding belongs on the detail page for `key`: its ticker key, or its price symbol ("BRK-B" for BRK.B). */
export function matchesHoldingKey(h: Pick<GroupableHolding, 'ticker' | 'name' | 'isCash'>, key: string, symbol: string | null): boolean {
  const k = key.trim();
  if (tickerKey(h) === k || tickerKey(h) === k.toUpperCase()) return true;
  return symbol !== null && symbol === k.toUpperCase();
}

export type TickerGroup<T extends GroupableHolding> = ReturnType<typeof totals<T>> & {
  key: string;
  ticker: string | null;
  name: string;
  isCash: boolean;
  quantity: number;
  /** Average cost per share, over the positions that report a cost. */
  avgCost: number | null;
  /** The latest price reported for it. */
  price: number;
  positions: T[];
};

export function groupByTicker<T extends GroupableHolding>(rows: T[]): TickerGroup<T>[] {
  const map = new Map<string, T[]>();
  for (const h of rows) map.set(tickerKey(h), [...(map.get(tickerKey(h)) ?? []), h]);
  return [...map]
    .map(([key, list]) => {
      const positions = [...list].sort((a, b) => b.valueCents - a.valueCents);
      const first = positions[0]!;
      const withCost = positions.filter((h) => h.costBasisCents !== null && !h.isCash && h.quantity > 0);
      const costQty = withCost.reduce((s, h) => s + h.quantity, 0);
      return {
        key,
        ticker: first.ticker?.trim() || null,
        name: first.name,
        isCash: first.isCash,
        quantity: positions.reduce((s, h) => s + h.quantity, 0),
        avgCost: costQty > 0 ? withCost.reduce((s, h) => s + h.costBasisCents!, 0) / 100 / costQty : null,
        price: first.price,
        positions,
        ...totals(positions),
      };
    })
    .sort((a, b) => b.valueCents - a.valueCents);
}

/* ---------- Sorting (a per-person preference, used by both views) ---------- */

export const HOLDING_SORT_KEYS = ['value', 'gain', 'gainPct', 'name'] as const;
export type HoldingSortKey = (typeof HOLDING_SORT_KEYS)[number];
export type HoldingSort = { key: HoldingSortKey; dir: 'asc' | 'desc' };
export const DEFAULT_HOLDING_SORT: HoldingSort = { key: 'value', dir: 'desc' };
export const HOLDING_SORT_LABELS: Record<HoldingSortKey, string> = { value: 'Value', gain: 'Gain $', gainPct: 'Gain %', name: 'Name' };

/** Name sorts A→Z first; the numbers sort largest first. */
export const firstSortDir = (key: HoldingSortKey): HoldingSort['dir'] => (key === 'name' ? 'asc' : 'desc');

/** Tapping a sort: a new key starts in its usual direction; tapping the one already chosen reverses it. */
export const nextHoldingSort = (current: HoldingSort, key: HoldingSortKey): HoldingSort =>
  current.key === key ? { key, dir: current.dir === 'asc' ? 'desc' : 'asc' } : { key, dir: firstSortDir(key) };

/**
 * The sort on screen and the one last saved (polish 2026-12-18). The lists are ordered by `shown`
 * right away when a sort is tapped; before, the pressed button changed at once but the order waited
 * for the save and a whole page refresh, so on a slow connection "Value" was pressed while the list
 * was still by gain.
 */
export type HoldingSortState = { shown: HoldingSort; saved: HoldingSort };

export const holdingSortState = (sort: HoldingSort): HoldingSortState => ({ shown: sort, saved: sort });

/** Tapping a sort button: the list re-orders now; saving follows. */
export const tapHoldingSort = (state: HoldingSortState, key: HoldingSortKey): HoldingSortState => ({ ...state, shown: nextHoldingSort(state.shown, key) });

const sameSort = (a: HoldingSort, b: HoldingSort) => a.key === b.key && a.dir === b.dir;

/** A save finished. If it failed, the list goes back to the last saved sort, unless a later tap already moved on. */
export function holdingSortSaved(state: HoldingSortState, attempted: HoldingSort, ok: boolean): HoldingSortState {
  if (ok) return { ...state, saved: attempted };
  return sameSort(state.shown, attempted) ? { ...state, shown: state.saved } : state;
}

/**
 * What the list is sorted by, in words, under the sort buttons (QA 2026-12-18: on By account the
 * accounts are sorted too, so the holdings inside each account looked unsorted). `view` is the list shown.
 */
export function sortCaption(sort: HoldingSort, view: 'account' | 'ticker' | 'single'): string {
  const up = sort.dir === 'asc';
  const what = { value: 'value', gain: 'gain $', gainPct: 'gain %', name: 'name' }[sort.key];
  const order = sort.key === 'name' ? (up ? 'A to Z' : 'Z to A') : up ? 'smallest first' : 'largest first';
  const blanks = sort.key === 'gain' || sort.key === 'gainPct' ? '. No gain (no cost basis, or cash) goes last' : '';
  if (view === 'account') return `Accounts by ${what}, ${order}, and the holdings inside each the same way${blanks}. By ticker lists every holding in one order.`;
  return `By ${what}, ${order}${blanks}.`;
}

/** Saved as "key:dir", for example "gainPct:desc". Anything else falls back to largest value first. */
export function parseHoldingSort(text: string | null | undefined): HoldingSort {
  const [key, dir] = (text ?? '').split(':');
  if (!(HOLDING_SORT_KEYS as readonly string[]).includes(key ?? '') || (dir !== 'asc' && dir !== 'desc')) return DEFAULT_HOLDING_SORT;
  return { key: key as HoldingSortKey, dir };
}
export const formatHoldingSort = (s: HoldingSort) => `${s.key}:${s.dir}`;

type Sortable = { name: string; valueCents: number; gainCents: number | null; costCents: number };

/** A number that can be compared: anything missing or not finite (NaN from a missing price or cost) is blank. */
const known = (v: number | null | undefined): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);

/**
 * Sorts by the chosen key; items with no gain (no cost basis, cash, or a value that can't be worked
 * out) go last either way, largest value first among themselves. The comparator never sees NaN, so
 * blanks can't end up interleaved with real gains (QA finding 15).
 */
export function sortHoldings<T>(items: T[], sort: HoldingSort, metrics: (item: T) => Sortable): T[] {
  const sign = sort.dir === 'asc' ? 1 : -1;
  const pick = (m: Sortable): number | string | null => {
    if (sort.key === 'value') return known(m.valueCents);
    if (sort.key === 'name') return m.name.toLowerCase();
    const gain = known(m.gainCents);
    if (gain === null) return null;
    if (sort.key === 'gain') return gain;
    const cost = known(m.costCents);
    return cost !== null && cost > 0 ? gain / cost : null;
  };
  const value = (m: Sortable) => known(m.valueCents) ?? 0;
  return items
    .map((item) => ({ item, m: metrics(item) }))
    .map((x) => ({ ...x, v: pick(x.m) }))
    .sort((a, b) => {
      if (a.v === null || b.v === null) return a.v === b.v ? value(b.m) - value(a.m) : a.v === null ? 1 : -1;
      const c = typeof a.v === 'string' ? a.v.localeCompare(b.v as string) : a.v - (b.v as number);
      return c !== 0 ? sign * c : value(b.m) - value(a.m);
    })
    .map((x) => x.item);
}

/** One holding's numbers for sorting. `label` is what "Name" sorts on. */
export function holdingMetrics(h: GroupableHolding, label: string = h.ticker ?? h.name): Sortable {
  const hasGain = h.costBasisCents !== null && h.costBasisCents !== undefined && !h.isCash;
  return { name: label, valueCents: h.valueCents, gainCents: hasGain ? h.valueCents - h.costBasisCents! : null, costCents: hasGain ? h.costBasisCents! : 0 };
}
