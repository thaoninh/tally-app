/**
 * The one definition of a fixed cost (QA 2026-12-17, finding 12). Cash flow, Reports, the
 * Transactions "Fixed costs" filter, the Cash flow drill-down and the AI ideas all use it:
 *
 *   money out that you marked as a fixed cost, plus every mortgage or rent payment, whether or not
 *   you marked it: anything filed under the home's "Mortgage & rent" category (or a top-level
 *   "Rent"/"…mortgage…" expense category), anything filed under an investment property's mortgage
 *   type, and the payments Tally estimates from the Mortgages tab.
 *
 * Before this, a mortgage counted as fixed only in a month Tally had to estimate it (no bank payment
 * found), so the same mortgage was fixed in one month or view and not in another.
 */

export type HousingCategory = { id: number; name: string; kind: string; parentId: number | null };

/** Short wording for captions and tooltips. */
export const FIXED_COSTS_DEFINITION = 'Costs you marked as fixed, plus every mortgage and rent payment';

const HOME = /mortgage|^rent$|&\s*rent\b/i;
const PROPERTY = /mortgage/i;

/** The categories whose costs always count as fixed: mortgage and rent. */
export function housingCategoryIds(categories: HousingCategory[]): Set<number> {
  const groups = new Set(categories.filter((c) => c.kind === 'group').map((c) => c.id));
  return new Set(
    categories
      .filter((c) => c.kind === 'expense')
      .filter((c) => (c.parentId === null ? HOME.test(c.name.trim()) : groups.has(c.parentId) && PROPERTY.test(c.name)))
      .map((c) => c.id),
  );
}

/** Whether one counted row (or transaction) is a fixed cost. Income never is. */
export function isFixedCost(
  row: { kind?: 'income' | 'expense' | string; fixedCost: boolean; categoryId: number | null; fromMortgage?: string },
  housing: Set<number>,
): boolean {
  if (row.kind !== undefined && row.kind !== 'expense') return false;
  return row.fixedCost || row.fromMortgage !== undefined || (row.categoryId !== null && housing.has(row.categoryId));
}
