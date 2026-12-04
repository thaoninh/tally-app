/** Today's price for one symbol, with the move since the last close. */
export type Quote = {
  symbol: string;
  name: string | null;
  price: number;
  previousClose: number;
  /** Price minus the previous close, in the quote's currency. */
  change: number;
  /** Percent, e.g. 1.25 for +1.25 %. */
  changePercent: number;
  currency: string;
  /** When the price was last traded (ISO). */
  marketTime: string | null;
  /** True during regular trading hours. */
  marketOpen: boolean;
};

type YahooChart = {
  chart?: {
    result?: {
      meta?: {
        symbol?: string;
        currency?: string;
        longName?: string;
        shortName?: string;
        regularMarketPrice?: number;
        regularMarketTime?: number;
        chartPreviousClose?: number;
        previousClose?: number;
        currentTradingPeriod?: { regular?: { start?: number; end?: number } };
      };
    }[] | null;
    error?: { description?: string } | null;
  };
};

/** Reads a quote out of Yahoo's chart response (range=1d). Returns null for unknown symbols. */
export function parseYahooQuote(body: unknown, now: Date = new Date()): Quote | null {
  const meta = (body as YahooChart)?.chart?.result?.[0]?.meta;
  const price = meta?.regularMarketPrice;
  const previousClose = meta?.chartPreviousClose ?? meta?.previousClose;
  if (!meta?.symbol || typeof price !== 'number' || !(price > 0) || typeof previousClose !== 'number' || !(previousClose > 0)) return null;
  const change = price - previousClose;
  const regular = meta.currentTradingPeriod?.regular;
  const t = now.getTime() / 1000;
  return {
    symbol: meta.symbol.toUpperCase(),
    name: meta.longName?.trim() || meta.shortName?.trim() || null,
    price,
    previousClose,
    change,
    changePercent: (change / previousClose) * 100,
    currency: meta.currency ?? 'USD',
    marketTime: meta.regularMarketTime ? new Date(meta.regularMarketTime * 1000).toISOString() : null,
    marketOpen: !!regular?.start && !!regular?.end && t >= regular.start && t < regular.end,
  };
}

/**
 * What you type in the watchlist box → Yahoo's symbol. "brk.b" → "BRK-B", "$aapl" → "AAPL".
 * Returns null when it can't be a ticker.
 */
export function normalizeSymbol(input: string): string | null {
  const t = input.trim().replace(/^\$/, '').toUpperCase().replace(/\./g, '-');
  return /^[A-Z0-9^][A-Z0-9\-=^]{0,14}$/.test(t) ? t : null;
}

/** A holding as Investment watch needs it: its price symbol, shares and value. */
export type WatchHolding = { symbol: string; name: string; quantity: number; valueCents: number };

export type HoldingMove = {
  symbol: string;
  name: string;
  shares: number;
  valueCents: number;
  quote: Quote | null;
  /** How much your position in it moved today, in cents. Null without a quote. */
  dayChangeCents: number | null;
};

/**
 * One row per ticker you hold (the same fund in two accounts is added up), biggest first, with
 * today's move on your shares. Positions without a share count (entered by hand as a percent)
 * move with their value instead.
 */
export function holdingMoves(holdings: WatchHolding[], quotes: Map<string, Quote>) {
  const bySymbol = new Map<string, { symbol: string; name: string; shares: number; valueCents: number }>();
  for (const h of holdings) {
    const row = bySymbol.get(h.symbol) ?? { symbol: h.symbol, name: h.name, shares: 0, valueCents: 0 };
    row.shares += h.quantity > 0 ? h.quantity : 0;
    row.valueCents += h.valueCents;
    bySymbol.set(h.symbol, row);
  }
  const rows: HoldingMove[] = [...bySymbol.values()].map((r) => {
    const quote = quotes.get(r.symbol) ?? null;
    let dayChangeCents: number | null = null;
    if (quote) {
      dayChangeCents = r.shares > 0 ? Math.round(r.shares * quote.change * 100) : Math.round((r.valueCents * quote.change) / quote.price);
    }
    return { ...r, name: quote?.name ?? r.name, quote, dayChangeCents };
  });
  rows.sort((a, b) => b.valueCents - a.valueCents);

  const priced = rows.filter((r) => r.dayChangeCents !== null);
  const dayChangeCents = priced.reduce((s, r) => s + r.dayChangeCents!, 0);
  // Today's move against what those positions were worth at the last close.
  const valueCents = priced.reduce((s, r) => s + (r.shares > 0 ? Math.round(r.shares * r.quote!.price * 100) : r.valueCents), 0);
  const before = valueCents - dayChangeCents;
  return {
    rows,
    total: { dayChangeCents, changePercent: before > 0 ? (dayChangeCents / before) * 100 : 0, priced: priced.length },
  };
}

/** Yahoo's symbol → Finnhub's, or null for what Finnhub's free tier doesn't price (crypto, indexes). */
export function finnhubSymbol(symbol: string): string | null {
  if (symbol.startsWith('^') || symbol.includes('=') || /-USD$/.test(symbol)) return null;
  return symbol.replace(/-/g, '.'); // BRK-B → BRK.B
}

/** US regular trading hours: weekdays 9:30–16:00 New York time (market holidays not known). */
export function usMarketOpen(now: Date = new Date()): boolean {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', weekday: 'short', hour: 'numeric', minute: 'numeric', hourCycle: 'h23' })
      .formatToParts(now)
      .map((p) => [p.type, p.value]),
  );
  if (parts.weekday === 'Sat' || parts.weekday === 'Sun') return false;
  const minutes = Number(parts.hour) * 60 + Number(parts.minute);
  return minutes >= 9 * 60 + 30 && minutes < 16 * 60;
}

type FinnhubQuote = { c?: number; pc?: number; t?: number };

/** Reads Finnhub's /quote answer. It answers zeros for symbols it doesn't know. */
export function parseFinnhubQuote(symbol: string, body: unknown, now: Date = new Date()): Quote | null {
  const { c: price, pc: previousClose, t } = (body ?? {}) as FinnhubQuote;
  if (typeof price !== 'number' || !(price > 0) || typeof previousClose !== 'number' || !(previousClose > 0)) return null;
  const change = price - previousClose;
  return {
    symbol,
    name: null,
    price,
    previousClose,
    change,
    changePercent: (change / previousClose) * 100,
    currency: 'USD',
    marketTime: t ? new Date(t * 1000).toISOString() : null,
    marketOpen: usMarketOpen(now),
  };
}

/**
 * Puts items in the order you chose: symbols you placed come first, by position; the rest keep
 * their default order after them (new holdings, say).
 */
export function applyOrder<T extends { symbol: string }>(items: T[], order: Map<string, number>): T[] {
  return items
    .map((item, i) => ({ item, i, pos: order.get(item.symbol) }))
    .sort((a, b) => (a.pos ?? Infinity) - (b.pos ?? Infinity) || a.i - b.i)
    .map((x) => x.item);
}

/** Moves the symbol at `from` by `by` places (−1 up, +1 down, −Infinity to the top). */
export function moveSymbol(symbols: string[], from: number, by: number): string[] {
  const to = Math.max(0, Math.min(symbols.length - 1, from + by));
  if (from < 0 || from >= symbols.length || to === from) return symbols;
  const next = [...symbols];
  const [moved] = next.splice(from, 1);
  next.splice(to, 0, moved!);
  return next;
}
