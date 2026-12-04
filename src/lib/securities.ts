const EXCHANGES = /^(nasdaq|nyse|nyse american|nyse arca|amex|cboe|bats|otc|otc markets)$/i;

/**
 * True when a brokerage's name for a security says nothing about the company: empty, just the
 * ticker, or "<ticker> - <exchange>". Plaid sends names like "Ant - Nasdaq" for newly listed
 * stocks (Anthropic, ticker ANT) until its data provider catches up.
 */
export function isPlaceholderName(name: string | null | undefined, ticker: string | null | undefined): boolean {
  const n = (name ?? '').trim();
  if (!n) return true;
  const t = (ticker ?? '').trim().toLowerCase();
  if (!t) return false;
  if (n.toLowerCase() === t) return true;
  const parts = n.split(/\s+-\s+/);
  return parts.length === 2 && parts[0]!.toLowerCase() === t && EXCHANGES.test(parts[1]!);
}

/** The name to keep: the brokerage's, unless it is a placeholder and a real one is already known. */
export function betterSecurityName(incoming: string, known: string | null | undefined, ticker: string | null): string {
  if (known && isPlaceholderName(incoming, ticker) && !isPlaceholderName(known, ticker)) return known;
  return incoming;
}
