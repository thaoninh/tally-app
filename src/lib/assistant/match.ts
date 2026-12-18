/**
 * Loose name matching for Ask Tally: "amex checking" finds "Rewards Checking · American Express",
 * "property 1 rent" finds "Property 1 · Rent". Scores run from 0 (nothing alike) to 1 (the same).
 */

const ALIASES: Record<string, string> = { amex: 'american express', bofa: 'bank of america', cc: 'card' };

export function normalize(text: string): string {
  return text
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, ' ')
    // "401(K)" → "401 k" → "401k", so it matches "401k".
    .replace(/(\d) ([a-z])(?= |$)/g, '$1$2')
    .split(' ')
    .filter(Boolean)
    .map((w) => ALIASES[w] ?? w)
    .join(' ');
}

const STOP = new Set(['the', 'a', 'an', 'my', 'our', 'of', 'at', 'from', 'to', 'for', 'and', 'account', 'charge', 'charges', 'transaction', 'transactions', 'payment']);
const words = (text: string) => normalize(text).split(' ').filter((w) => w && !STOP.has(w));
/** "groceries" ~ "grocery", "checking" ~ "check". */
const sameWord = (a: string, b: string) => a === b || (a.length >= 4 && b.length >= 4 && (a.startsWith(b.slice(0, -1)) || b.startsWith(a.slice(0, -1))));

export function nameScore(query: string, candidate: string): number {
  const q = normalize(query);
  const c = normalize(candidate);
  if (!q || !c) return 0;
  if (q === c) return 1;
  if (c.includes(q) || q.includes(c)) return 0.9;
  const qw = words(query);
  const cw = words(candidate);
  if (!qw.length || !cw.length) return 0;
  const found = qw.filter((w) => cw.some((x) => sameWord(w, x))).length;
  return (0.8 * found) / qw.length;
}

/** Words that describe what a row is rather than name it: "the Farmers market entry" is "Farmers market". */
const GENERIC = new Set([...STOP, 'entry', 'entries', 'expense', 'expenses', 'income', 'deposit', 'purchase', 'purchases', 'one', 'called', 'named']);
const nameWords = (text: string) => normalize(text).split(' ').filter((w) => w && !GENERIC.has(w));

/**
 * The same name, not just a similar one (QA 2026-12-18: “delete Farmers market” offered eight other
 * entries sharing a word). Case, punctuation and words like “the … entry” don't count.
 */
export function sameName(query: string, candidate: string): boolean {
  const q = nameWords(query);
  return q.length > 0 && q.join(' ') === nameWords(candidate).join(' ');
}

/** The candidates that fit a name, best first; only those within reach of the best one. */
export function bestMatches<T>(query: string, items: T[], label: (item: T) => string | string[], min = 0.5): T[] {
  const scored = items
    .map((item) => {
      const labels = [label(item)].flat();
      return { item, score: Math.max(...labels.map((l) => nameScore(query, l))) };
    })
    .filter((s) => s.score >= min)
    .sort((a, b) => b.score - a.score);
  const top = scored[0]?.score ?? 0;
  return scored.filter((s) => s.score >= top - 0.05).map((s) => s.item);
}
