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

/** Saved as "key:dir", for example "gainPct:desc". Anything else falls back to largest value first. */
export function parseHoldingSort(text: string | null | undefined): HoldingSort {
  const [key, dir] = (text ?? '').split(':');
  if (!(HOLDING_SORT_KEYS as readonly string[]).includes(key ?? '') || (dir !== 'asc' && dir !== 'desc')) return DEFAULT_HOLDING_SORT;
  return { key: key as HoldingSortKey, dir };
}
export const formatHoldingSort = (s: HoldingSort) => `${s.key}:${s.dir}`;

type Sortable = { name: string; valueCents: number; gainCents: number | null; costCents: number };

/** Sorts by the chosen key; items with no gain (no cost basis, or cash) go last either way. */
export function sortHoldings<T>(items: T[], sort: HoldingSort, metrics: (item: T) => Sortable): T[] {
  const sign = sort.dir === 'asc' ? 1 : -1;
  const pick = (m: Sortable): number | string | null => {
    if (sort.key === 'value') return m.valueCents;
    if (sort.key === 'name') return m.name.toLowerCase();
    if (m.gainCents === null) return null;
    if (sort.key === 'gain') return m.gainCents;
    return m.costCents > 0 ? m.gainCents / m.costCents : null;
  };
  return items
    .map((item) => ({ item, m: metrics(item) }))
    .map((x) => ({ ...x, v: pick(x.m) }))
    .sort((a, b) => {
      if (a.v === null || b.v === null) return a.v === b.v ? b.m.valueCents - a.m.valueCents : a.v === null ? 1 : -1;
      const c = typeof a.v === 'string' ? a.v.localeCompare(b.v as string) : a.v - (b.v as number);
      return c !== 0 ? sign * c : b.m.valueCents - a.m.valueCents;
    })
    .map((x) => x.item);
}

/** One holding's numbers for sorting. `label` is what "Name" sorts on. */
export function holdingMetrics(h: GroupableHolding, label: string = h.ticker ?? h.name): Sortable {
  const hasGain = h.costBasisCents !== null && !h.isCash;
  return { name: label, valueCents: h.valueCents, gainCents: hasGain ? h.valueCents - h.costBasisCents! : null, costCents: hasGain ? h.costBasisCents! : 0 };
}
