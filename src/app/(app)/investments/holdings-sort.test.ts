import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

vi.mock('@/app/actions', () => ({ saveHoldingsSort: async () => ({ ok: true, data: null }) }));

const { HoldingsByTicker, HoldingsInAccount } = await import('./HoldingsList');
const { HoldingsSort, HoldingsSortProvider } = await import('./HoldingsSort');

const row = (securityId: number, ticker: string, valueCents: number, costBasisCents: number) => ({
  accountId: 1,
  accountName: 'Brokerage',
  institutionName: 'Fidelity',
  securityId,
  ticker,
  name: ticker,
  isCash: false,
  quantity: 1,
  price: valueCents / 100,
  valueCents,
  costBasisCents,
  edited: null,
});
// By value: BIG, MID, SMALL. By gain: SMALL (+500), MID (+100), BIG (-100).
const rows = [row(1, 'BIG', 10_000, 10_100), row(2, 'MID', 5_000, 4_900), row(3, 'SMALL', 1_000, 500)];
const order = (html: string) => [...html.matchAll(/href="\/investments\/holding\/([A-Z]+)/g)].map((m) => m[1]);

describe('holdings lists follow the sort on screen (polish 2026-12-18)', () => {
  it('orders by the sort held for the buttons, not a separately passed one', () => {
    // The page's own sort prop says gain; the sort on screen (the provider's) is value.
    const html = renderToStaticMarkup(
      createElement(HoldingsSortProvider, {
        sort: { key: 'value', dir: 'desc' },
        children: [
          createElement(HoldingsSort, { key: 'buttons', view: 'ticker' }),
          createElement(HoldingsByTicker, { key: 'list', rows, total: 16_000, sort: { key: 'gain', dir: 'desc' } }),
        ],
      }),
    );
    expect(order(html)).toEqual(['BIG', 'MID', 'SMALL']);
    expect(html).toMatch(/aria-pressed="true"[^>]*>Value/);
  });

  it('uses the sort it is given outside the provider', () => {
    const html = renderToStaticMarkup(createElement(HoldingsInAccount, { rows, sort: { key: 'gain', dir: 'desc' } }));
    expect(order(html)).toEqual(['SMALL', 'MID', 'BIG']);
  });
});
