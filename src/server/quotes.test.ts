import { describe, expect, it } from 'vitest';
import { accounts, holdings, securities, user } from '@/db/schema';
import type { Quote } from '@/lib/quotes';
import { addManualHolding } from './manual-holdings';
import { addToWatchlist, fetchQuotes, listLiveHoldings, finnhubQuotes, investmentWatch, listWatchlist, removeFromWatchlist, getWatchOrder, setWatchOrder, withBackup, type QuoteSource } from './quotes';
import { testDb as freshDb } from './test-db';

/** A fresh database with two people, A and B. */
async function testDb() {
  const db = await freshDb();
  await db.insert(user).values([
    { id: 'A', name: 'A', email: 'a@x.test' },
    { id: 'B', name: 'B', email: 'b@x.test' },
  ]);
  return db;
}

const PRICES: Record<string, [number, number]> = { VTI: [101, 100], AAPL: [198, 200], 'BRK-B': [500, 495], FXAIX: [210, 200] };
const fake: QuoteSource = async (symbol) => {
  const p = PRICES[symbol];
  if (!p) return null;
  const [price, previousClose] = p;
  return { symbol, name: `${symbol} Inc.`, price, previousClose, change: price - previousClose, changePercent: ((price - previousClose) / previousClose) * 100, currency: 'USD', marketTime: null, marketOpen: true } satisfies Quote;
};

describe('watchlist', () => {
  it('adds known tickers once, cleans them up, and removes them', async () => {
    const db = await testDb();
    expect(await addToWatchlist(db, 'A', ' brk.b ', fake)).toBe('BRK-B');
    await addToWatchlist(db, 'A', 'BRK-B', fake);
    await expect(addToWatchlist(db, 'A', 'NOPE', fake)).rejects.toThrow(/No price found for NOPE/);
    await expect(addToWatchlist(db, 'A', 'not a ticker', fake)).rejects.toThrow(/doesn’t look like a ticker/);
    expect((await listWatchlist(db, 'A')).map((w) => [w.symbol, w.name])).toEqual([['BRK-B', 'BRK-B Inc.']]);
    await removeFromWatchlist(db, 'A', 'BRK-B');
    expect(await listWatchlist(db, 'A')).toEqual([]);
  });

  it('leaves out symbols whose quote fails', async () => {
    const flaky: QuoteSource = async (s) => (s === 'AAPL' ? Promise.reject(new Error('down')) : fake(s));
    const quotes = await fetchQuotes(['VTI', 'AAPL', 'VTI'], flaky);
    expect([...quotes.keys()]).toEqual(['VTI']);
  });
});

describe('investmentWatch', () => {
  it('shows today’s move on held tickers (skipping cash and hidden accounts) and the watchlist', async () => {
    const db = await testDb();
    const [brokerage, hidden, k401] = await db
      .insert(accounts)
      .values([
        { name: 'Brokerage', type: 'investment', balanceCents: 150_000 },
        { name: 'Old', type: 'investment', balanceCents: 1_000, hidden: true },
        { name: '401k', type: 'retirement', balanceCents: 200_000 },
      ])
      .returning({ id: accounts.id });
    const [vti, aapl, cash] = await db
      .insert(securities)
      .values([
        { plaidSecurityId: 's-vti', ticker: 'VTI', name: 'Vanguard Total', type: 'etf' },
        { plaidSecurityId: 's-aapl', ticker: 'AAPL', name: 'Apple', type: 'equity' },
        { plaidSecurityId: 's-cash', ticker: 'CUR:USD', name: 'Cash', type: 'cash', isCash: true },
      ])
      .returning({ id: securities.id });
    await db.insert(holdings).values([
      { accountId: brokerage!.id, securityId: vti!.id, quantity: 10, price: 100, valueCents: 100_000 },
      { accountId: brokerage!.id, securityId: cash!.id, quantity: 500, price: 1, valueCents: 50_000 },
      { accountId: hidden!.id, securityId: aapl!.id, quantity: 5, price: 200, valueCents: 100_000 },
    ]);
    await addManualHolding(db, k401!.id, { name: 'Fidelity 500', ticker: 'FXAIX', type: 'mutual fund', percent: 100, shares: null });
    await addToWatchlist(db, 'A', 'aapl', fake);

    const watch = await investmentWatch(db, 'A', fake);
    expect(watch.holdings.rows.map((r) => [r.symbol, r.dayChangeCents])).toEqual([
      ['FXAIX', Math.round((200_000 * 10) / 210)],
      ['VTI', 1000],
    ]);
    expect(watch.holdings.total.dayChangeCents).toBe(1000 + Math.round((200_000 * 10) / 210));
    expect(watch.watchlist.map((w) => [w.symbol, w.quote?.price])).toEqual([['AAPL', 198]]);
    expect(watch.marketOpen).toBe(true);
  });
});

describe('listLiveHoldings', () => {
  it('prices holdings with the same quote Investment watch shows (bug #30)', async () => {
    const db = await testDb();
    const [brokerage] = await db.insert(accounts).values({ name: 'Brokerage', type: 'investment', balanceCents: 300_000 }).returning({ id: accounts.id });
    const [vti, odd, cash] = await db
      .insert(securities)
      .values([
        { plaidSecurityId: 'l-vti', ticker: 'VTI', name: 'Vanguard', type: 'etf' },
        { plaidSecurityId: 'l-odd', ticker: 'ODD', name: 'No quote', type: 'equity' },
        { plaidSecurityId: 'l-cash', ticker: 'CUR:USD', name: 'Cash', type: 'cash', isCash: true },
      ])
      .returning({ id: securities.id });
    await db.insert(holdings).values([
      { accountId: brokerage!.id, securityId: vti!.id, quantity: 10, price: 90, priceDate: '2026-12-01', valueCents: 90_000 },
      { accountId: brokerage!.id, securityId: odd!.id, quantity: 2, price: 50, valueCents: 10_000 },
      { accountId: brokerage!.id, securityId: cash!.id, quantity: 500, price: 1, valueCents: 50_000 },
    ]);
    const rows = await listLiveHoldings(db, fake);
    expect(rows.map((h) => [h.ticker, h.price, h.valueCents, h.live, h.brokeragePrice])).toEqual([
      ['VTI', 101, 101_000, true, 90],
      ['CUR:USD', 1, 50_000, false, 1],
      ['ODD', 50, 10_000, false, 50],
    ]);
    const watch = await investmentWatch(db, 'A', fake);
    expect(watch.holdings.rows.find((r) => r.symbol === 'VTI')?.quote?.price).toBe(rows[0]!.price);
  });
});

describe('Finnhub backup', () => {
  it('asks Finnhub with the key in a header, using its symbol', async () => {
    const calls: { url: string; token: string | null }[] = [];
    const fetchImpl = (async (url: URL, init: RequestInit) => {
      calls.push({ url: String(url), token: new Headers(init.headers).get('X-Finnhub-Token') });
      return Response.json({ c: 500, pc: 495, t: 0 });
    }) as unknown as typeof fetch;
    const q = await finnhubQuotes('key-123', fetchImpl)('BRK-B');
    expect(q).toMatchObject({ symbol: 'BRK-B', price: 500, previousClose: 495 });
    expect(calls).toEqual([{ url: 'https://finnhub.io/api/v1/quote?symbol=BRK.B', token: 'key-123' }]);
  });

  it('does nothing without a key or for symbols it can’t price', async () => {
    const fetchImpl = (async () => {
      throw new Error('should not be called');
    }) as unknown as typeof fetch;
    expect(await finnhubQuotes('', fetchImpl)('AAPL')).toBeNull();
    expect(await finnhubQuotes('key', fetchImpl)('BTC-USD')).toBeNull();
  });

  it('is used only when the main source fails or has no price', async () => {
    const backupAsked: string[] = [];
    const main: QuoteSource = async (s) => (s === 'DOWN' ? Promise.reject(new Error('503')) : fake(s));
    const backup: QuoteSource = async (s) => {
      backupAsked.push(s);
      return s === 'DOWN' ? fake('VTI').then((q) => q && { ...q, symbol: 'DOWN' }) : null;
    };
    const source = withBackup(main, backup);
    expect((await source('VTI'))?.price).toBe(101);
    expect((await source('DOWN'))?.symbol).toBe('DOWN');
    expect(await source('NOPE')).toBeNull();
    expect(backupAsked).toEqual(['DOWN', 'NOPE']);
  });
});

describe('watch order', () => {
  it('shows each list in the order you saved, and forgets removed watchlist tickers', async () => {
    const db = await testDb();
    const [brokerage] = await db.insert(accounts).values({ name: 'Brokerage', type: 'investment', balanceCents: 300_000 }).returning({ id: accounts.id });
    const [vti, aapl] = await db
      .insert(securities)
      .values([
        { plaidSecurityId: 'o-vti', ticker: 'VTI', name: 'Vanguard', type: 'etf' },
        { plaidSecurityId: 'o-aapl', ticker: 'AAPL', name: 'Apple', type: 'equity' },
      ])
      .returning({ id: securities.id });
    await db.insert(holdings).values([
      { accountId: brokerage!.id, securityId: vti!.id, quantity: 20, price: 100, valueCents: 200_000 },
      { accountId: brokerage!.id, securityId: aapl!.id, quantity: 5, price: 200, valueCents: 100_000 },
    ]);
    for (const t of ['VTI', 'AAPL', 'BRK-B']) await addToWatchlist(db, 'A', t, fake);

    let watch = await investmentWatch(db, 'A', fake);
    expect(watch.holdings.rows.map((r) => r.symbol)).toEqual(['VTI', 'AAPL']); // biggest first by default

    await setWatchOrder(db, 'A', 'holdings', ['AAPL', 'VTI']);
    await setWatchOrder(db, 'A', 'watchlist', ['BRK-B', 'VTI', 'BRK-B']);
    watch = await investmentWatch(db, 'A', fake);
    expect(watch.holdings.rows.map((r) => r.symbol)).toEqual(['AAPL', 'VTI']);
    expect(watch.watchlist.map((w) => w.symbol)).toEqual(['BRK-B', 'VTI', 'AAPL']);

    await removeFromWatchlist(db, 'A', 'BRK-B');
    expect([...(await getWatchOrder(db, 'A', 'watchlist')).keys()]).toEqual(['VTI']);
    expect([...(await getWatchOrder(db, 'A', 'holdings')).keys()]).toEqual(['AAPL', 'VTI']);
  });
});

describe('per person', () => {
  it('keeps each person’s watchlist and order to themselves', async () => {
    const db = await testDb();
    const [brokerage] = await db.insert(accounts).values({ name: 'Brokerage', type: 'investment', balanceCents: 300_000 }).returning({ id: accounts.id });
    const [vti, aapl] = await db
      .insert(securities)
      .values([
        { plaidSecurityId: 'p-vti', ticker: 'VTI', name: 'Vanguard', type: 'etf' },
        { plaidSecurityId: 'p-aapl', ticker: 'AAPL', name: 'Apple', type: 'equity' },
      ])
      .returning({ id: securities.id });
    await db.insert(holdings).values([
      { accountId: brokerage!.id, securityId: vti!.id, quantity: 20, price: 100, valueCents: 200_000 },
      { accountId: brokerage!.id, securityId: aapl!.id, quantity: 5, price: 200, valueCents: 100_000 },
    ]);

    await addToWatchlist(db, 'A', 'BRK-B', fake);
    await addToWatchlist(db, 'B', 'BRK-B', fake);
    await addToWatchlist(db, 'B', 'FXAIX', fake);
    await setWatchOrder(db, 'A', 'holdings', ['AAPL', 'VTI']);
    await setWatchOrder(db, 'B', 'watchlist', ['FXAIX', 'BRK-B']);
    await removeFromWatchlist(db, 'A', 'BRK-B');

    const a = await investmentWatch(db, 'A', fake);
    const b = await investmentWatch(db, 'B', fake);
    // Both see the household's holdings, each in their own order.
    expect(a.holdings.rows.map((r) => r.symbol)).toEqual(['AAPL', 'VTI']);
    expect(b.holdings.rows.map((r) => r.symbol)).toEqual(['VTI', 'AAPL']);
    // A removing BRK-B leaves B's list alone.
    expect(a.watchlist).toEqual([]);
    expect(b.watchlist.map((w) => w.symbol)).toEqual(['FXAIX', 'BRK-B']);
  });
});
