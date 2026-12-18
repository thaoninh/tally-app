import type { FlowRow } from '@/server/data';
import { AREA_COLORS, FLAG_COLORS } from './format';
import { TILES, type TileKey } from './tiles';

export const total = (rows: FlowRow[], kind: 'income' | 'expense', area?: FlowRow['area']) =>
  rows.filter((r) => r.kind === kind && (area === undefined || r.area === area)).reduce((s, r) => s + r.cents, 0);

/** Spending marked as recurring or as a fixed cost, across every area. */
const flagged = (rows: FlowRow[], flag: 'recurring' | 'fixedCost') =>
  rows.filter((r) => r.kind === 'expense' && r[flag]).reduce((s, r) => s + r.cents, 0);

export function summarize(rows: FlowRow[]) {
  const income = total(rows, 'income');
  const spending = total(rows, 'expense');
  return {
    income,
    spending,
    net: income - spending,
    job: total(rows, 'income', 'job'),
    rentalIncome: total(rows, 'income', 'rental'),
    rentalCosts: total(rows, 'expense', 'rental'),
    rentalNet: total(rows, 'income', 'rental') - total(rows, 'expense', 'rental'),
    benefits: total(rows, 'income', 'card_benefit'),
    businessIncome: total(rows, 'income', 'business'),
    business: total(rows, 'expense', 'business'),
    personal: total(rows, 'expense', 'personal'),
    otherIncome: total(rows, 'income', 'personal'),
    fixed: flagged(rows, 'fixedCost'),
    recurring: flagged(rows, 'recurring'),
  };
}

/** Sums by category, largest first. */
export function byCategory(rows: FlowRow[]) {
  const map = new Map<number | null, number>();
  for (const r of rows) map.set(r.categoryId, (map.get(r.categoryId) ?? 0) + r.cents);
  return [...map.entries()].map(([categoryId, cents]) => ({ categoryId, cents })).sort((a, b) => b.cents - a.cents);
}

export type Summary = ReturnType<typeof summarize>;

/** One line of Home's month card: money in is positive, money out negative, so the lines add up. */
export type MonthLine = { tile: TileKey; label: string; cents: number; color: string };

/**
 * The area lines on Home's month card and Cash flow's tiles (QA 2026-12-18 B5), in a fixed order:
 * every kind of money in and out, signed, so they always add up to Left over (`net`) to the cent.
 * Each is named as its drill-down (`TILES`). A line with nothing in the period is left out (it adds
 * nothing).
 */
export function monthLines(s: Summary): MonthLine[] {
  const line = (tile: TileKey, cents: number, color: string): MonthLine => ({ tile, label: TILES[tile].title, cents, color });
  const lines: MonthLine[] = [
    line('job', s.job, AREA_COLORS.job),
    line('rental', s.rentalNet, AREA_COLORS.rental),
    line('business-income', s.businessIncome, AREA_COLORS.business),
    line('benefits', s.benefits, AREA_COLORS.card_benefit),
    line('other-income', s.otherIncome, '#94a3b8'),
    line('business', -s.business, AREA_COLORS.business),
    line('personal', -s.personal, AREA_COLORS.personal),
  ];
  return lines.filter((l) => l.cents !== 0);
}

/** One area tile on Cash flow: money in or out shows as a positive amount; the property net keeps its sign. */
export type AreaTile = MonthLine & { flow: 'in' | 'out' | 'net'; shownCents: number };

/**
 * Cash flow's area tiles: the same lines as Home's month card, so the tiles add up to Left over too
 * (before, Other income and Business income had no tile and the tiles came up short).
 */
export function areaTiles(s: Summary): AreaTile[] {
  return monthLines(s).map((l) =>
    l.tile === 'rental'
      ? { ...l, flow: 'net', shownCents: l.cents }
      : { ...l, flow: l.cents > 0 ? 'in' : 'out', shownCents: Math.abs(l.cents) },
  );
}

/**
 * A Cash flow tile that is part of the money out above it (fixed costs, recurring costs), not more
 * of it: these are already counted in the area tiles, so they sit apart, under "Of which", and are
 * never added to them (polish 2026-12-18 A2). `cents` is signed like the area lines: money out is
 * negative. Recurring is left out when it's exactly the fixed costs (QA finding 12): `alsoRecurring`
 * says so on the fixed tile instead.
 */
export type SubsetTile = { tile: Extract<TileKey, 'fixed' | 'recurring'>; label: string; cents: number; color: string; alsoRecurring: boolean };

export function subsetTiles(s: Summary): SubsetTile[] {
  const sameAsRecurring = s.recurring === s.fixed && s.fixed > 0;
  const tiles: SubsetTile[] = [{ tile: 'fixed', label: TILES.fixed.title, cents: -s.fixed, color: FLAG_COLORS.fixed, alsoRecurring: sameAsRecurring }];
  if (!sameAsRecurring) tiles.push({ tile: 'recurring', label: TILES.recurring.title, cents: -s.recurring, color: FLAG_COLORS.recurring, alsoRecurring: false });
  return tiles.filter((t) => t.cents !== 0);
}
