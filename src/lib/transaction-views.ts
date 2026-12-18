/**
 * The Transactions page's quick views (the pill row) and sort orders, and what each means as a
 * filter. One place, so the pills, the page and the tests agree on what "Money out" lists.
 */

export type TransactionSort = 'newest' | 'oldest' | 'largest' | 'smallest';

export const SORTS: { key: TransactionSort; label: string }[] = [
  { key: 'newest', label: 'Newest first' },
  { key: 'oldest', label: 'Oldest first' },
  { key: 'largest', label: 'Largest amount' },
  { key: 'smallest', label: 'Smallest amount' },
];

/** The sort in a `?sort=` value; anything else is the default, newest first. */
export function parseSort(value: string | undefined | null): TransactionSort {
  return SORTS.some((s) => s.key === value) ? (value as TransactionSort) : 'newest';
}

/** Amount sorts list rows out of date order, so the list shows each row's date instead of day headings. */
export const sortsByDate = (sort: TransactionSort) => sort === 'newest' || sort === 'oldest';

export const VIEWS = [
  { key: '', label: 'All' },
  { key: 'review', label: 'To review' },
  { key: 'income', label: 'Money in' },
  { key: 'expense', label: 'Money out' },
  { key: 'refunds', label: 'Refunds' },
  { key: 'recurring', label: 'Recurring' },
  { key: 'fixed', label: 'Fixed costs' },
  { key: 'business', label: 'Business' },
  { key: 'rental', label: 'Business investment' },
  { key: 'card_benefit', label: 'Card benefits' },
] as const;

export type ViewFilter = {
  /** The category kind (uncategorized money goes by its sign), as Cash flow counts it. */
  kind?: 'income' | 'expense';
  /** Which way the money moved: in (amount > 0) or out (amount < 0). */
  direction?: 'in' | 'out';
};

/**
 * What a money view lists (QA 2026-12-18 B2). "Money out" is money that left: spending, never a
 * refund, even one filed under a spending category (+$199.24 back from Airbnb used to show there).
 * "Money in" is income that came in. Refunds, money back under a spending category, have their own
 * view. Transfers and transactions left out of reports are in none of the three.
 */
export function moneyView(view: string | undefined): ViewFilter | null {
  if (view === 'income') return { kind: 'income', direction: 'in' };
  if (view === 'expense') return { kind: 'expense', direction: 'out' };
  if (view === 'refunds') return { kind: 'expense', direction: 'in' };
  return null;
}

/**
 * A money view's total (polish 2026-12-18 A5): the listed rows added up, so the list and its total use
 * the one membership rule (`moneyView`) and always agree. `cents` is signed: Money out is negative.
 */
export function viewTotal(rows: { amountCents: number }[]): { count: number; cents: number } {
  return { count: rows.length, cents: rows.reduce((s, r) => s + r.amountCents, 0) };
}

/**
 * Money that came in but isn't in "Money in": a +$ row under a spending category (a refund, a friend
 * paying back dinner). Home's Money in, Cash flow and Reports count it as less spending, by its
 * category, so it's listed under Refunds and the Money in view says so instead of hiding it.
 */
export const NOT_IN_MONEY_IN = 'refunds' as const;

/** Every query key the Transactions filters set; "Clear filters" removes them all. */
export const FILTER_KEYS = ['q', 'account', 'category', 'period', 'from', 'to', 'view', 'sort', 'limit'] as const;

export function hasFilters(params: URLSearchParams): boolean {
  return FILTER_KEYS.some((k) => k !== 'limit' && params.get(k));
}

/** The query string with every filter removed (other keys, if any, stay). */
export function clearFilters(params: URLSearchParams): URLSearchParams {
  const next = new URLSearchParams(params);
  for (const k of FILTER_KEYS) next.delete(k);
  return next;
}

/** How long typing pauses before the list follows the search box. */
export const SEARCH_DELAY_MS = 300;

/** The search to apply for what's typed, or null when the list already shows it (spaces don't count). */
export function searchToApply(typed: string, current: string): string | null {
  const q = typed.trim();
  return q === current.trim() ? null : q;
}

/**
 * What the search box should hold once the address's search changes: null keeps what's typed. The
 * address echoing a search this box sent (any in `sent`, as replies can arrive late) never overwrites
 * newer typing; a change from anywhere else (Clear, Back, a link) replaces stale text.
 */
export function syncedSearch(urlQ: string, typed: string, sent: readonly string[]): string | null {
  if (urlQ === typed.trim() || sent.includes(urlQ)) return null;
  return urlQ;
}
