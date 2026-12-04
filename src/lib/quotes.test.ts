import { describe, expect, it } from 'vitest';
import { applyOrder, finnhubSymbol, holdingMoves, moveSymbol, normalizeSymbol, parseFinnhubQuote, parseYahooQuote, usMarketOpen, type Quote } from './quotes';

const chart = (meta: object) => ({ chart: { result: [{ meta }], error: null } });
const NOW = new Date('2026-11-20T16:00:00Z');
const open = { start: Date.parse('2026-11-20T14:30:00Z') / 1000, end: Date.parse('2026-11-20T21:00:00Z') / 1000 };

const quote = (symbol: string, price: number, previousClose: number): Quote => ({
  symbol,
  name: null,
  price,
  previousClose,
  change: price - previousClose,
  changePercent: ((price - previousClose) / previousClose) * 100,
  currency: 'USD',
  marketTime: null,
  marketOpen: true,
});

describe('parseYahooQuote', () => {
  it('reads price, change and the market state', () => {
    const q = parseYahooQuote(
      chart({ symbol: 'aapl', currency: 'USD', longName: 'Apple Inc.', regularMarketPrice: 202, chartPreviousClose: 200, regularMarketTime: 1795188057, currentTradingPeriod: { regular: open } }),
      NOW,
    );
    expect(q).toMatchObject({ symbol: 'AAPL', name: 'Apple Inc.', price: 202, previousClose: 200, change: 2, changePercent: 1, marketOpen: true });
  });

  it('is closed outside trading hours and falls back to previousClose', () => {
    const q = parseYahooQuote(chart({ symbol: 'VTI', regularMarketPrice: 99, previousClose: 100, currentTradingPeriod: { regular: open } }), new Date('2026-11-20T22:00:00Z'));
    expect(q?.marketOpen).toBe(false);
    expect(q?.changePercent).toBeCloseTo(-1);
  });

  it('returns null for unknown symbols', () => {
    expect(parseYahooQuote({ chart: { result: null, error: { description: 'No data found' } } })).toBeNull();
    expect(parseYahooQuote(chart({ symbol: 'X', regularMarketPrice: 0, chartPreviousClose: 1 }))).toBeNull();
    expect(parseYahooQuote(null)).toBeNull();
  });
});

describe('normalizeSymbol', () => {
  it('cleans what people type', () => {
    expect(normalizeSymbol(' aapl ')).toBe('AAPL');
    expect(normalizeSymbol('$tsla')).toBe('TSLA');
    expect(normalizeSymbol('brk.b')).toBe('BRK-B');
    expect(normalizeSymbol('btc-usd')).toBe('BTC-USD');
    expect(normalizeSymbol('^gspc')).toBe('^GSPC');
  });

  it('rejects things that are not tickers', () => {
    expect(normalizeSymbol('')).toBeNull();
    expect(normalizeSymbol('apple inc')).toBeNull();
    expect(normalizeSymbol('CUR:USD')).toBeNull();
    expect(normalizeSymbol('A'.repeat(20))).toBeNull();
  });
});

describe('holdingMoves', () => {
  it('adds up a ticker held in two accounts and works out the day move on your shares', () => {
    const { rows, total } = holdingMoves(
      [
        { symbol: 'VTI', name: 'Vanguard', quantity: 10, valueCents: 100_000 },
        { symbol: 'VTI', name: 'Vanguard', quantity: 5, valueCents: 50_000 },
        { symbol: 'AAPL', name: 'Apple', quantity: 2, valueCents: 40_000 },
      ],
      new Map([
        ['VTI', quote('VTI', 101, 100)],
        ['AAPL', quote('AAPL', 198, 200)],
      ]),
    );
    expect(rows.map((r) => [r.symbol, r.shares, r.valueCents, r.dayChangeCents])).toEqual([
      ['VTI', 15, 150_000, 1500],
      ['AAPL', 2, 40_000, -400],
    ]);
    expect(total.dayChangeCents).toBe(1100);
    // Worth 15 × 101 + 2 × 198 = 1911 now, 1900 at the last close.
    expect(total.changePercent).toBeCloseTo((11 / 1900) * 100);
  });

  it('moves a position without shares by its value, and skips tickers with no quote', () => {
    const { rows, total } = holdingMoves(
      [
        { symbol: 'FXAIX', name: '401k fund', quantity: 0, valueCents: 200_000 },
        { symbol: 'ODD', name: 'No quote', quantity: 3, valueCents: 9_000 },
      ],
      new Map([['FXAIX', quote('FXAIX', 102, 100)]]),
    );
    expect(rows[0]!.dayChangeCents).toBe(Math.round((200_000 * 2) / 102));
    expect(rows[1]!.dayChangeCents).toBeNull();
    expect(total.priced).toBe(1);
  });

  it('is zero with nothing held', () => {
    expect(holdingMoves([], new Map()).total).toEqual({ dayChangeCents: 0, changePercent: 0, priced: 0 });
  });
});

describe('Finnhub', () => {
  it('maps symbols and skips what its free tier lacks', () => {
    expect(finnhubSymbol('AAPL')).toBe('AAPL');
    expect(finnhubSymbol('BRK-B')).toBe('BRK.B');
    expect(finnhubSymbol('BTC-USD')).toBeNull();
    expect(finnhubSymbol('^GSPC')).toBeNull();
    expect(finnhubSymbol('EURUSD=X')).toBeNull();
  });

  it('reads a quote and treats zeros as unknown', () => {
    const q = parseFinnhubQuote('AAPL', { c: 202, d: 2, dp: 1, pc: 200, t: 1795188057 }, NOW);
    expect(q).toMatchObject({ symbol: 'AAPL', price: 202, previousClose: 200, change: 2, changePercent: 1, marketOpen: true });
    expect(parseFinnhubQuote('FXAIX', { c: 0, d: null, dp: null, pc: 0, t: 0 })).toBeNull();
    expect(parseFinnhubQuote('X', null)).toBeNull();
  });

  it('knows US trading hours in New York time', () => {
    expect(usMarketOpen(new Date('2026-11-20T14:29:00Z'))).toBe(false); // Fri 9:29
    expect(usMarketOpen(new Date('2026-11-20T14:30:00Z'))).toBe(true); // Fri 9:30
    expect(usMarketOpen(new Date('2026-11-20T20:59:00Z'))).toBe(true); // Fri 15:59
    expect(usMarketOpen(new Date('2026-11-20T21:00:00Z'))).toBe(false); // Fri 16:00
    expect(usMarketOpen(new Date('2026-11-21T16:00:00Z'))).toBe(false); // Saturday
    expect(usMarketOpen(new Date('2026-07-06T13:30:00Z'))).toBe(true); // summer time, 9:30
  });
});

describe('ordering', () => {
  const items = ['VTI', 'AAPL', 'MSFT', 'BND'].map((symbol) => ({ symbol }));

  it('puts placed symbols first and keeps the rest in their default order', () => {
    expect(applyOrder(items, new Map([['MSFT', 0], ['BND', 1]])).map((i) => i.symbol)).toEqual(['MSFT', 'BND', 'VTI', 'AAPL']);
    expect(applyOrder(items, new Map()).map((i) => i.symbol)).toEqual(['VTI', 'AAPL', 'MSFT', 'BND']);
    // A saved symbol you no longer hold is just ignored.
    expect(applyOrder(items, new Map([['GONE', 0], ['AAPL', 1]])).map((i) => i.symbol)).toEqual(['AAPL', 'VTI', 'MSFT', 'BND']);
  });

  it('moves up, down and to the top, staying in bounds', () => {
    const s = ['A', 'B', 'C', 'D'];
    expect(moveSymbol(s, 2, -1)).toEqual(['A', 'C', 'B', 'D']);
    expect(moveSymbol(s, 1, 1)).toEqual(['A', 'C', 'B', 'D']);
    expect(moveSymbol(s, 3, -Infinity)).toEqual(['D', 'A', 'B', 'C']);
    expect(moveSymbol(s, 0, -1)).toBe(s);
    expect(moveSymbol(s, 3, 1)).toBe(s);
  });
});
