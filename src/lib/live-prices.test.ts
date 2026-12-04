import { describe, expect, it } from 'vitest';
import { applyLivePrices, priceSourceNote } from './live-prices';
import type { Quote } from './quotes';

const quote = (symbol: string, price: number, currency = 'USD'): Quote => ({
  symbol,
  name: null,
  price,
  previousClose: price,
  change: 0,
  changePercent: 0,
  currency,
  marketTime: '2026-12-03T17:00:00.000Z',
  marketOpen: true,
});
const row = (ticker: string | null, quantity: number, price: number, isCash = false) => ({
  ticker,
  quantity,
  price,
  priceDate: '2026-12-01',
  valueCents: Math.round(quantity * price * 100),
  isCash,
});
const symbolOf = (h: { ticker: string | null }) => h.ticker;

describe('applyLivePrices', () => {
  it('prices a holding with the live quote and values it at shares × that price (bug #30: ANT)', () => {
    const [ant] = applyLivePrices([row('ANT', 2279.485, 91.88)], new Map([['ANT', quote('ANT', 111.78)]]), symbolOf);
    expect(ant).toMatchObject({ price: 111.78, valueCents: Math.round(2279.485 * 111.78 * 100), live: true, brokeragePrice: 91.88, brokeragePriceDate: '2026-12-01' });
  });

  it('keeps the brokerage numbers for cash, no shares, no quote, or a non-USD quote', () => {
    const quotes = new Map([
      ['CASH', quote('CASH', 2)],
      ['ZERO', quote('ZERO', 2)],
      ['EUR', quote('EUR', 2, 'EUR')],
    ]);
    const rows = [row('CASH', 10, 1, true), row('ZERO', 0, 5), row('NONE', 3, 4), row('EUR', 3, 4)];
    const out = applyLivePrices(rows, quotes, symbolOf);
    out.forEach((h, i) => expect(h).toMatchObject({ live: false, price: rows[i]!.price, valueCents: rows[i]!.valueCents }));
  });
});

describe('priceSourceNote', () => {
  const live = { live: true, brokeragePrice: 1, brokeragePriceDate: '2026-12-01', quoteTime: null, isCash: false };
  const stale = { ...live, live: false };
  it('says where prices come from', () => {
    expect(priceSourceNote([live])).toBe('Live market prices, same as Investment watch');
    expect(priceSourceNote([live, stale])).toBe('Live market prices, same as Investment watch; the rest as reported by your brokerage');
    expect(priceSourceNote([stale])).toMatch(/^Prices as of .+, as reported by your brokerage$/);
    expect(priceSourceNote([{ ...live, isCash: true }])).toBeNull();
  });
});
