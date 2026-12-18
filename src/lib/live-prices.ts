import { shortDate } from './format';
import type { Quote } from './quotes';

type PricedHolding = { quantity: number; price: number; priceDate: string | null; valueCents: number; isCash: boolean };

/** Where a holding's price came from, so a page can say so. */
export type PriceSource = {
  /** True when the price is today's market quote (the one Home's Investment watch shows). */
  live: boolean;
  /** What the brokerage last reported through Plaid, and the day it was for. */
  brokeragePrice: number;
  brokeragePriceDate: string | null;
  /** When the live quote last traded (ISO), if known. */
  quoteTime: string | null;
};

/**
 * Prices holdings with the same live quotes as Home's Investment watch, so every screen shows one
 * price per ticker (bug #30). Value becomes shares × that price. Cash, positions without a share
 * count, and tickers with no quote keep the brokerage's numbers.
 */
export function applyLivePrices<T extends PricedHolding>(
  holdings: T[],
  quotes: Map<string, Quote>,
  symbolOf: (h: T) => string | null,
): (T & PriceSource)[] {
  return holdings.map((h) => {
    const brokerage = { brokeragePrice: h.price, brokeragePriceDate: h.priceDate };
    const symbol = h.isCash || !(h.quantity > 0) ? null : symbolOf(h);
    const quote = symbol ? quotes.get(symbol) : undefined;
    if (!quote || (quote.currency && quote.currency !== 'USD')) return { ...h, ...brokerage, live: false, quoteTime: null };
    return {
      ...h,
      ...brokerage,
      price: quote.price,
      valueCents: Math.round(h.quantity * quote.price * 100),
      live: true,
      quoteTime: quote.marketTime,
    };
  });
}

/** One line for a page header saying where its prices came from. */
export function priceSourceNote(rows: (PriceSource & { isCash: boolean })[]): string | null {
  const priced = rows.filter((r) => !r.isCash);
  if (!priced.length) return null;
  const brokerageDate = priced.map((r) => r.brokeragePriceDate).filter((d): d is string => !!d).sort().at(-1);
  const live = priced.filter((r) => r.live).length;
  if (live === 0) return brokerageDate ? `Prices as of ${shortDate(brokerageDate)}, as reported by your brokerage` : null;
  const rest = live < priced.length ? '; the rest as reported by your brokerage' : '';
  return `Live market prices, same as Investment watch${rest}`;
}

/** When the newest live quote among these holdings traded (ISO), for an "as of" caption. */
export function latestQuoteTime(rows: (PriceSource & { isCash: boolean })[]): string | null {
  return rows.filter((r) => r.live && r.quoteTime).map((r) => r.quoteTime!).sort().at(-1) ?? null;
}
