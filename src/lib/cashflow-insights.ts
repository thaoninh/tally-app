import type { FlowRow } from '@/server/data';
import { byCategory, summarize } from './summary';

export type CategoryShare = {
  categoryId: number | null;
  /** Money spent, in cents. */
  cents: number;
  /** Share of all spending, 0 to 1 (null when nothing was spent). */
  ofSpending: number | null;
  /** Share of income, 0 to 1 (null when there is no income). */
  ofIncome: number | null;
};

/** How a period's money splits up. Shares are null when the number they divide by is zero. */
export type Insights = {
  income: number;
  spending: number;
  /** Income minus spending. Negative means more went out than came in. */
  leftOver: number;
  fixed: number;
  recurring: number;
  /** Spending that is not marked as a fixed cost. */
  variable: number;
  fixedOfIncome: number | null;
  fixedOfSpending: number | null;
  recurringOfIncome: number | null;
  variableOfIncome: number | null;
  spendingOfIncome: number | null;
  /** Left over as a share of income: the savings rate. Negative when overspending. */
  leftOverOfIncome: number | null;
  categories: CategoryShare[];
};

const share = (part: number, whole: number): number | null => (whole > 0 ? part / whole : null);

/** The numbers behind Cash flow's "Where the money goes" and the AI's advice, from one set of rows. */
export function cashFlowInsights(rows: FlowRow[]): Insights {
  const s = summarize(rows);
  const variable = s.spending - s.fixed;
  const categories = byCategory(rows.filter((r) => r.kind === 'expense'))
    .filter((c) => c.cents > 0)
    .sort((a, b) => b.cents - a.cents)
    .map((c) => ({
      categoryId: c.categoryId,
      cents: c.cents,
      ofSpending: share(c.cents, s.spending),
      ofIncome: share(c.cents, s.income),
    }));
  return {
    income: s.income,
    spending: s.spending,
    leftOver: s.net,
    fixed: s.fixed,
    recurring: s.recurring,
    variable,
    fixedOfIncome: share(s.fixed, s.income),
    fixedOfSpending: share(s.fixed, s.spending),
    recurringOfIncome: share(s.recurring, s.income),
    variableOfIncome: share(variable, s.income),
    spendingOfIncome: share(s.spending, s.income),
    leftOverOfIncome: s.income > 0 ? s.net / s.income : null,
    categories,
  };
}

/** "34%", "<1%" for a sliver, "—" when there is nothing to divide by. */
export function percentText(value: number | null): string {
  if (value === null) return '—';
  const pct = value * 100;
  if (pct > 0 && pct < 0.5) return '<1%';
  return `${Math.round(pct)}%`;
}
