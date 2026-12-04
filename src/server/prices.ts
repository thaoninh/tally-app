import { and, asc, eq, gte, inArray, sql } from 'drizzle-orm';
import type { Db } from '@/db';
import { priceFetches, priceHistory, securities } from '@/db/schema';
import { isPlaceholderName } from '@/lib/securities';

export type Close = { date: string; close: number };
/** Daily closes for a symbol, and the company's name when the source knows it. */
export type PriceSource = (symbol: string) => Promise<{ closes: Close[]; name?: string | null }>;

/** Prices are fetched again once they are this old (they change once a trading day). */
const FRESH_MS = 18 * 60 * 60 * 1000;
/** A symbol that failed (unknown fund, say) is retried after a week. */
const FAILED_RETRY_MS = 7 * 24 * 60 * 60 * 1000;

export const BENCHMARKS = [
  { symbol: 'SPY', label: 'S&P 500' },
  { symbol: 'QQQ', label: 'Nasdaq 100' },
  { symbol: 'VTI', label: 'Total US market' },
  { symbol: 'VT', label: 'Total world' },
] as const;

/** Plaid's ticker → the symbol Yahoo uses, or null for cash and things with no public price. */
export function priceSymbol(ticker: string | null, type: string | null, isCash: boolean): string | null {
  if (isCash || !ticker) return null;
  const t = ticker.trim().toUpperCase();
  if (!/^[A-Z0-9.\-^]{1,12}$/.test(t)) return null; // e.g. "CUR:USD" or CUSIPs with spaces
  if (type === 'cryptocurrency') return `${t}-USD`;
  return t.replace(/\./g, '-');
}

/** Two years of daily adjusted closes from Yahoo Finance's public chart endpoint. */
export function yahooPrices(fetchImpl: typeof fetch = fetch): PriceSource {
  return async (symbol) => {
    const url = new URL(`https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}`);
    url.searchParams.set('range', '2y');
    url.searchParams.set('interval', '1d');
    const response = await fetchImpl(url, { headers: { 'user-agent': 'Mozilla/5.0 (Tally)' }, signal: AbortSignal.timeout(8000) });
    if (!response.ok) throw new Error(`prices answered ${response.status}`);
    const body = (await response.json()) as {
      chart?: { result?: { timestamp?: number[]; indicators?: { adjclose?: { adjclose?: (number | null)[] }[]; quote?: { close?: (number | null)[] }[] }; meta?: { longName?: string; shortName?: string } }[] };
    };
    const r = body.chart?.result?.[0];
    const times = r?.timestamp ?? [];
    const closes = r?.indicators?.adjclose?.[0]?.adjclose ?? r?.indicators?.quote?.[0]?.close ?? [];
    const out: Close[] = [];
    times.forEach((t, i) => {
      const c = closes[i];
      // Trading days are New York dates; 14:30 UTC + a few hours stays on the same date.
      if (typeof c === 'number' && c > 0) out.push({ date: new Date((t + 6 * 3600) * 1000).toISOString().slice(0, 10), close: c });
    });
    if (!out.length) throw new Error('no prices');
    return { closes: out, name: r?.meta?.longName?.trim() || r?.meta?.shortName?.trim() || null };
  };
}

/** Fetches prices for symbols not fetched recently. Never throws; failures are remembered. */
export async function refreshPrices(db: Db, symbols: string[], options: { source?: PriceSource; now?: Date } = {}) {
  const now = options.now ?? new Date();
  const source = options.source ?? yahooPrices();
  const unique = [...new Set(symbols)];
  if (!unique.length) return;
  const last = new Map((await db.select().from(priceFetches).where(inArray(priceFetches.symbol, unique))).map((f) => [f.symbol, f]));
  const due = unique.filter((s) => {
    const f = last.get(s);
    if (!f) return true;
    return now.getTime() - f.fetchedAt.getTime() >= (f.error ? FAILED_RETRY_MS : FRESH_MS);
  });
  const names = new Map<string, string>();
  // A few at a time, to be polite to the price source.
  for (let i = 0; i < due.length; i += 4) {
    await Promise.all(
      due.slice(i, i + 4).map(async (symbol) => {
        let error: string | null = null;
        try {
          const { closes, name } = await source(symbol);
          if (name) names.set(symbol, name);
          for (let j = 0; j < closes.length; j += 500) {
            await db
              .insert(priceHistory)
              .values(closes.slice(j, j + 500).map((c) => ({ symbol, ...c })))
              .onConflictDoUpdate({ target: [priceHistory.symbol, priceHistory.date], set: { close: sql`excluded.close` } });
          }
        } catch (e) {
          error = e instanceof Error ? e.message : 'failed';
        }
        await db
          .insert(priceFetches)
          .values({ symbol, fetchedAt: now, error })
          .onConflictDoUpdate({ target: priceFetches.symbol, set: { fetchedAt: now, error } });
      }),
    );
  }
  await nameUnnamedSecurities(db, names);
}

/**
 * Gives securities the brokerage only knows as "Ant - Nasdaq" (a new listing) the company's
 * real name from the price source. Sync keeps that name afterwards (see betterSecurityName).
 */
async function nameUnnamedSecurities(db: Db, names: Map<string, string>) {
  if (!names.size) return;
  const rows = await db.select({ id: securities.id, ticker: securities.ticker, name: securities.name, type: securities.type, isCash: securities.isCash }).from(securities);
  for (const row of rows) {
    if (!isPlaceholderName(row.name, row.ticker)) continue;
    const symbol = priceSymbol(row.ticker, row.type, row.isCash);
    const name = symbol ? names.get(symbol) : undefined;
    if (name && !isPlaceholderName(name, row.ticker)) await db.update(securities).set({ name }).where(eq(securities.id, row.id));
  }
}

export async function priceSeries(db: Db, symbols: string[], from: string): Promise<Map<string, Close[]>> {
  const map = new Map<string, Close[]>();
  if (!symbols.length) return map;
  const rows = await db
    .select()
    .from(priceHistory)
    .where(and(inArray(priceHistory.symbol, [...new Set(symbols)]), gte(priceHistory.date, from)))
    .orderBy(asc(priceHistory.symbol), asc(priceHistory.date));
  for (const r of rows) {
    const list = map.get(r.symbol) ?? [];
    list.push({ date: r.date, close: r.close });
    map.set(r.symbol, list);
  }
  return map;
}

export async function priceFetchError(db: Db, symbol: string) {
  const [f] = await db.select().from(priceFetches).where(eq(priceFetches.symbol, symbol));
  return f?.error ?? null;
}
