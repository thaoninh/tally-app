import { money } from '@/lib/format';

/**
 * "Coffee this year" (polish 2026-12-18 A4): the transactions with "coffee" in the name and the
 * Coffee category are two different sets. A search by words also finds coffee beans filed under
 * Groceries and misses a Starbucks run with no "coffee" in its name, so its total ($149.54) differs
 * from the category's ($135.41, as Cash flow counts it). Both are said, with the difference and the
 * merchants that make it, so the answer adds up.
 */

/** One row in either set. `amountCents` is signed (money out negative); a receipt-split part carries its part. */
export type MatchRow = { id: number; name: string; amountCents: number; category: string };

/** Rows of one merchant (and category), added up. */
export type MerchantSum = { name: string; category: string; cents: number; count: number };

export type KeywordVsCategory = {
  keywordCents: number;
  categoryCents: number;
  /** keywordCents − categoryCents: what the two sets disagree by, signed. */
  differenceCents: number;
  /** Rows with the words in the name that aren't counted in the category (another category, transfers, left out). */
  elsewhere: MerchantSum[];
  /** Rows counted in the category without the words in the name. */
  notNamed: MerchantSum[];
  /** For a transaction split by a receipt: the parts outside the category, which the word search counts in full. */
  splitRestCents: number;
  sentence: string;
};

const sumOf = (rows: { amountCents: number }[]) => rows.reduce((s, r) => s + r.amountCents, 0);
/** "$12.50 out", "$4.00 in", as the agent writes a transaction (no sign to double). */
const inOut = (cents: number) => `${money(Math.abs(cents))} ${cents < 0 ? 'out' : 'in'}`;

function byMerchant(rows: MatchRow[]): MerchantSum[] {
  const map = new Map<string, MerchantSum>();
  for (const r of rows) {
    const key = `${r.name}\u0000${r.category}`;
    const m = map.get(key) ?? { name: r.name, category: r.category, cents: 0, count: 0 };
    m.cents += r.amountCents;
    m.count += 1;
    map.set(key, m);
  }
  return [...map.values()].sort((a, b) => Math.abs(b.cents) - Math.abs(a.cents) || a.name.localeCompare(b.name));
}

const listed = (sums: MerchantSum[], withCategory: boolean, max = 6) => {
  const shown = sums.slice(0, max).map((m) => `${m.name}${m.count > 1 ? ` ×${m.count}` : ''} ${inOut(m.cents)}${withCategory ? ` (${m.category})` : ''}`);
  const rest = sums.slice(max);
  if (rest.length) shown.push(`${rest.length} more, ${inOut(rest.reduce((s, m) => s + m.cents, 0))}`);
  return shown.join(', ');
};

/**
 * Both totals, their difference and the rows that make it. `keywordRows` are every transaction with
 * the words in the name (the search); `categoryRows` are the category's rows as Cash flow counts them
 * (a split transaction listed once per part in the category). Exact to the cent:
 * difference = elsewhere − notNamed + splitRest.
 */
export function keywordVsCategory(query: string, categoryName: string, keywordRows: MatchRow[], categoryRows: MatchRow[]): KeywordVsCategory {
  const inCategory = new Map<number, number>();
  for (const r of categoryRows) inCategory.set(r.id, (inCategory.get(r.id) ?? 0) + r.amountCents);
  const keywordIds = new Set(keywordRows.map((r) => r.id));
  const elsewhereRows = keywordRows.filter((r) => !inCategory.has(r.id));
  const notNamedRows = categoryRows.filter((r) => !keywordIds.has(r.id));
  // A transaction in both whose category part is less than the whole (a receipt split).
  const splitRestCents = keywordRows.filter((r) => inCategory.has(r.id)).reduce((s, r) => s + (r.amountCents - inCategory.get(r.id)!), 0);
  const keywordCents = sumOf(keywordRows);
  const categoryCents = sumOf(categoryRows);
  const differenceCents = keywordCents - categoryCents;
  const elsewhere = byMerchant(elsewhereRows);
  const notNamed = byMerchant(notNamedRows);

  const words = `“${query}”`;
  const both =
    `Transactions with ${words} in the name: ${inOut(keywordCents)} (${keywordRows.length}). ` +
    `The ${categoryName} category, as Cash flow counts it: ${inOut(categoryCents)} (${categoryRows.length}).`;
  let sentence: string;
  if (differenceCents === 0 && !elsewhere.length && !notNamed.length) {
    sentence = `${both} They are the same transactions.`;
  } else {
    const parts = [
      elsewhere.length && `${words} in the name but not in ${categoryName}: ${listed(elsewhere, true)}`,
      notNamed.length && `in ${categoryName} without ${words} in the name: ${listed(notNamed, false)}`,
      splitRestCents !== 0 && `the rest of receipts split across categories: ${inOut(splitRestCents)}`,
    ].filter(Boolean);
    sentence = `${both} The ${money(Math.abs(differenceCents))} difference: ${parts.join('; ')}.`;
  }
  return { keywordCents, categoryCents, differenceCents, elsewhere, notNamed, splitRestCents, sentence };
}

/** The category a search names ("coffee" → Coffee, "groceries" → Groceries), or undefined. Exact, ignoring case and a plural s. */
export function categoryNamed<T extends { name: string; kind: string }>(query: string, categories: T[]): T | undefined {
  const norm = (s: string) => s.trim().toLowerCase().replace(/s$/, '');
  const q = norm(query);
  if (!q) return undefined;
  const fits = categories.filter((c) => (c.kind === 'expense' || c.kind === 'income') && norm(c.name) === q);
  return fits.length === 1 ? fits[0] : undefined;
}
