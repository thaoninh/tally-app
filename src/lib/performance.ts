export type Close = { date: string; close: number };
export type PricedHolding = { symbol: string | null; valueCents: number; isCash: boolean };

export const RANGES = ['1M', '3M', 'YTD', '1Y', '2Y'] as const;
export type Range = (typeof RANGES)[number];

export function rangeStart(range: Range, today: string): string {
  const d = new Date(`${today}T00:00:00Z`);
  if (range === 'YTD') return `${today.slice(0, 4)}-01-01`;
  const months = { '1M': 1, '3M': 3, '1Y': 12, '2Y': 24 }[range];
  d.setUTCMonth(d.getUTCMonth() - months);
  return d.toISOString().slice(0, 10);
}

/** The close on or before each date (or the first one, for dates before the series starts). */
function closesOn(series: Close[], calendar: string[]): number[] {
  const out: number[] = [];
  let i = 0;
  for (const day of calendar) {
    while (i + 1 < series.length && series[i + 1]!.date <= day) i++;
    out.push(series[i]!.close);
  }
  return out;
}

/** Percent change of a price series over the calendar, starting at 0. */
export function seriesReturn(series: Close[] | undefined, calendar: string[]): number[] | null {
  if (!series?.length || !calendar.length) return null;
  const c = closesOn(series, calendar);
  return c.map((v) => v / c[0]! - 1);
}

/**
 * How today's holdings would have done over the calendar: each priced holding keeps its current
 * number of shares, cash stays flat, and holdings without a public price are left out.
 * Buying, selling and deposits during the period don't distort it.
 */
export function holdingsReturn(holdings: PricedHolding[], prices: Map<string, Close[]>, calendar: string[]) {
  let covered = 0;
  let total = 0;
  let cash = 0;
  const legs: { units: number; closes: number[] }[] = [];
  for (const h of holdings) {
    if (h.valueCents <= 0) continue;
    total += h.valueCents;
    if (h.isCash) {
      cash += h.valueCents;
      covered += h.valueCents;
      continue;
    }
    const series = h.symbol ? prices.get(h.symbol) : undefined;
    if (!series?.length || !calendar.length) continue;
    const latest = series.at(-1)!.close;
    legs.push({ units: h.valueCents / latest, closes: closesOn(series, calendar) });
    covered += h.valueCents;
  }
  if (!legs.length || !calendar.length) return { points: null, coveredCents: covered, totalCents: total };
  const values = calendar.map((_, i) => cash + legs.reduce((s, l) => s + l.units * l.closes[i]!, 0));
  return { points: values.map((v) => v / values[0]! - 1), coveredCents: covered, totalCents: total };
}
