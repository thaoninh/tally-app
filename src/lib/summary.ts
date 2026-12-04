import type { FlowRow } from '@/server/data';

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
