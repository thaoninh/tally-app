import { describe, expect, it } from 'vitest';
import { priceSymbol } from '@/server/prices';
import { holdingsReturn, rangeStart, seriesReturn } from './performance';

const cal = ['2026-01-02', '2026-01-05', '2026-01-06'];

describe('performance', () => {
  it('compares current holdings with a benchmark', () => {
    const spy = [
      { date: '2026-01-02', close: 100 },
      { date: '2026-01-05', close: 110 },
      { date: '2026-01-06', close: 105 },
    ];
    expect(seriesReturn(spy, cal)).toEqual([0, expect.closeTo(0.1), expect.closeTo(0.05)]);

    // $100 in a fund that doubled (so $50 at the start) and $100 cash: $150 → $200. A fund with no prices is left out.
    const prices = new Map([['FXAIX', [{ date: '2026-01-02', close: 50 }, { date: '2026-01-06', close: 100 }]]]);
    const r = holdingsReturn(
      [
        { symbol: 'FXAIX', valueCents: 100_00, isCash: false },
        { symbol: null, valueCents: 100_00, isCash: true },
        { symbol: 'NOPRICE', valueCents: 50_00, isCash: false },
      ],
      prices,
      cal,
    );
    expect(r.points).toEqual([0, 0, expect.closeTo(1 / 3)]); // Jan 5 carries Jan 2's close forward
    expect(r).toMatchObject({ coveredCents: 200_00, totalCents: 250_00 });
    expect(holdingsReturn([{ symbol: null, valueCents: 1, isCash: true }], prices, cal).points).toBeNull();
  });

  it('maps tickers and ranges', () => {
    expect(priceSymbol('BRK.B', 'equity', false)).toBe('BRK-B');
    expect(priceSymbol('BTC', 'cryptocurrency', false)).toBe('BTC-USD');
    expect(priceSymbol('CUR:USD', 'cash', false)).toBeNull();
    expect(priceSymbol('VTI', 'etf', true)).toBeNull();
    expect(rangeStart('YTD', '2026-11-18')).toBe('2026-01-01');
    expect(rangeStart('3M', '2026-11-18')).toBe('2026-08-18');
  });
});
