import { and, asc, eq } from 'drizzle-orm';
import type { Db } from '@/db';
import { watchOrder, watchlist, type WatchList } from '@/db/schema';
import { applyLivePrices } from '@/lib/live-prices';
import { applyOrder, finnhubSymbol, holdingMoves, normalizeSymbol, parseFinnhubQuote, parseYahooQuote, type Quote } from '@/lib/quotes';
import { listHoldings } from './data';
import { listManualHoldings } from './manual-holdings';
import { priceSymbol } from './prices';

export type QuoteSource = (symbol: string) => Promise<Quote | null>;

/** Seconds a quote is reused for, so reloading Home doesn't ask Yahoo again each time. */
const QUOTE_TTL_S = 120;

/** Today's quote from Yahoo Finance's public chart endpoint. Null when the symbol is unknown. */
export function yahooQuotes(fetchImpl: typeof fetch = fetch): QuoteSource {
  return async (symbol) => {
    const url = new URL(`https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}`);
    url.searchParams.set('range', '1d');
    url.searchParams.set('interval', '1d');
    const response = await fetchImpl(url, {
      headers: { 'user-agent': 'Mozilla/5.0 (Tally)' },
      signal: AbortSignal.timeout(6000),
      next: { revalidate: QUOTE_TTL_S },
    } as RequestInit);
    if (response.status === 404) return null;
    if (!response.ok) throw new Error(`quotes answered ${response.status}`);
    return parseYahooQuote(await response.json());
  };
}

export const finnhubConfigured = (): boolean => Boolean(process.env.FINNHUB_API_KEY?.trim());

/**
 * Today's quote from Finnhub's official API (free key, about 60 calls a minute). Its free tier
 * prices US stocks and ETFs only; mutual funds, crypto and indexes come back null.
 */
export function finnhubQuotes(apiKey = process.env.FINNHUB_API_KEY?.trim() ?? '', fetchImpl: typeof fetch = fetch): QuoteSource {
  return async (symbol) => {
    const theirs = finnhubSymbol(symbol);
    if (!apiKey || !theirs) return null;
    const url = new URL('https://finnhub.io/api/v1/quote');
    url.searchParams.set('symbol', theirs);
    const response = await fetchImpl(url, {
      headers: { 'X-Finnhub-Token': apiKey },
      signal: AbortSignal.timeout(6000),
      next: { revalidate: QUOTE_TTL_S },
    } as RequestInit);
    if (!response.ok) throw new Error(`Finnhub answered ${response.status}`);
    return parseFinnhubQuote(symbol, await response.json());
  };
}

/** Tries the main source, then the backup when the main one fails or doesn't know the symbol. */
export function withBackup(main: QuoteSource, backup: QuoteSource): QuoteSource {
  return async (symbol) => {
    const first = await main(symbol).catch(() => null);
    if (first) return first;
    return backup(symbol).catch(() => null);
  };
}

/** Yahoo first; Finnhub for stocks and ETFs when Yahoo is down, if a key is set. */
export function defaultQuotes(): QuoteSource {
  return finnhubConfigured() ? withBackup(yahooQuotes(), finnhubQuotes()) : yahooQuotes();
}

/** Quotes for many symbols, a few at a time. A symbol that fails is just left out. */
export async function fetchQuotes(symbols: string[], source: QuoteSource = defaultQuotes()) {
  const out = new Map<string, Quote>();
  const unique = [...new Set(symbols)];
  for (let i = 0; i < unique.length; i += 6) {
    await Promise.all(
      unique.slice(i, i + 6).map(async (symbol) => {
        const q = await source(symbol).catch(() => null);
        if (q) out.set(symbol, q);
      }),
    );
  }
  return out;
}

/**
 * Brokerage holdings priced with the same live quotes as Home's Investment watch (bug #30), so the
 * Investments lists and a holding's page show the price Home does. Falls back to the brokerage's
 * price for anything without a quote.
 */
export async function listLiveHoldings(db: Db, source: QuoteSource = defaultQuotes()) {
  const rows = await listHoldings(db);
  const symbolOf = (h: (typeof rows)[number]) => priceSymbol(h.ticker, h.type, h.isCash);
  const quotes = await fetchQuotes(rows.flatMap((h) => symbolOf(h) ?? []), source);
  return applyLivePrices(rows, quotes, symbolOf).sort((a, b) => b.valueCents - a.valueCents);
}
export type LiveHoldingRow = Awaited<ReturnType<typeof listLiveHoldings>>[number];

/** One person's watchlist, oldest first. */
export async function listWatchlist(db: Db, userId: string) {
  return db.select().from(watchlist).where(eq(watchlist.userId, userId)).orderBy(asc(watchlist.createdAt), asc(watchlist.symbol));
}

/** Adds a ticker after checking a price source knows it. Returns the symbol as stored. */
export async function addToWatchlist(db: Db, userId: string, input: string, source: QuoteSource = defaultQuotes()) {
  const symbol = normalizeSymbol(input);
  if (!symbol) throw new Error('That doesn’t look like a ticker. Try something like AAPL or VTI.');
  const quote = await source(symbol).catch(() => null);
  if (!quote) throw new Error(`No price found for ${symbol}. Check the ticker.`);
  await db.insert(watchlist).values({ userId, symbol, name: quote.name }).onConflictDoNothing();
  return symbol;
}

export async function removeFromWatchlist(db: Db, userId: string, symbol: string) {
  await db.delete(watchlist).where(and(eq(watchlist.userId, userId), eq(watchlist.symbol, symbol)));
  await db.delete(watchOrder).where(and(eq(watchOrder.userId, userId), eq(watchOrder.list, 'watchlist'), eq(watchOrder.symbol, symbol)));
}

/** One person's chosen order for one list, symbol → position. */
export async function getWatchOrder(db: Db, userId: string, list: WatchList) {
  const rows = await db.select().from(watchOrder).where(and(eq(watchOrder.userId, userId), eq(watchOrder.list, list)));
  return new Map(rows.map((r) => [r.symbol, r.position]));
}

/** Saves the whole list's order, top first. */
export async function setWatchOrder(db: Db, userId: string, list: WatchList, symbols: string[]) {
  const unique = [...new Set(symbols)];
  await db.delete(watchOrder).where(and(eq(watchOrder.userId, userId), eq(watchOrder.list, list)));
  if (unique.length) await db.insert(watchOrder).values(unique.map((symbol, position) => ({ userId, list, symbol, position })));
}

/**
 * Everything Home's Investment watch shows: the household's holdings with today's moves, and this
 * person's watchlist, each in this person's order.
 */
export async function investmentWatch(db: Db, userId: string, source: QuoteSource = defaultQuotes()) {
  const [plaid, manual, watched, holdingOrder, watchlistOrder] = await Promise.all([
    listHoldings(db),
    listManualHoldings(db),
    listWatchlist(db, userId),
    getWatchOrder(db, userId, 'holdings'),
    getWatchOrder(db, userId, 'watchlist'),
  ]);
  // Manual holdings only count while Plaid reports none for that account (as on Investments).
  const plaidAccounts = new Set(plaid.map((h) => h.accountId));
  const held = [...plaid, ...manual.filter((m) => !plaidAccounts.has(m.accountId))].flatMap((h) => {
    const symbol = priceSymbol(h.ticker, h.type, h.isCash);
    return symbol ? [{ symbol, name: h.name, quantity: h.quantity, valueCents: h.valueCents }] : [];
  });
  const quotes = await fetchQuotes([...held.map((h) => h.symbol), ...watched.map((w) => w.symbol)], source);
  const moves = holdingMoves(held, quotes);
  return {
    holdings: { ...moves, rows: applyOrder(moves.rows, holdingOrder) },
    watchlist: applyOrder(watched, watchlistOrder).map((w) => ({ symbol: w.symbol, name: quotes.get(w.symbol)?.name ?? w.name, quote: quotes.get(w.symbol) ?? null })),
    marketOpen: [...quotes.values()].some((q) => q.marketOpen),
    asOf: new Date().toISOString(),
  };
}
export type InvestmentWatchData = Awaited<ReturnType<typeof investmentWatch>>;
