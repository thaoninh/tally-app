import { ChevronDown } from 'lucide-react';
import Link from 'next/link';
import { categoryLabel } from '@/lib/categories';
import { percentText, type CategoryShare, type Insights } from '@/lib/cashflow-insights';
import { FLAG_COLORS, money, signedMoney } from '@/lib/format';
import type { Period } from '@/lib/periods';
import type { CategoryRow } from '@/server/data';
import { CashFlowAdvice } from './CashFlowAdvice';
import { Card, Empty } from './ui';

const SPENDING_COLOR = '#f43f5e';
const MAX_CATEGORIES = 8;

/** Where a period's money went: fixed costs and other spending as a share of income, and each category's share. */
export function CashFlowInsights({
  insights: i,
  categories,
  period,
}: {
  insights: Insights;
  categories: Map<number, CategoryRow>;
  period: Period;
}) {
  const empty = i.income === 0 && i.spending === 0;
  // The bar is as wide as the larger of money in and money out, so overspending still fits.
  const whole = Math.max(i.income, i.spending);
  const width = (cents: number) => (whole > 0 ? `${(Math.max(0, cents) / whole) * 100}%` : '0%');
  const overspent = i.leftOver < 0;

  const shown = i.categories.slice(0, MAX_CATEGORIES);
  const rest = i.categories.slice(MAX_CATEGORIES);
  const restCents = rest.reduce((s, c) => s + c.cents, 0);
  const max = Math.max(1, ...shown.map((c) => c.cents));

  const stats = [
    {
      label: 'Fixed costs',
      value: percentText(i.fixedOfIncome),
      unit: 'of income',
      note: `${money(i.fixed)} · ${percentText(i.fixedOfSpending)} of spending`,
      color: FLAG_COLORS.fixed,
    },
    {
      label: 'Other spending',
      value: percentText(i.variableOfIncome),
      unit: 'of income',
      note: `${money(i.variable)} not marked fixed`,
      color: SPENDING_COLOR,
    },
    {
      label: 'All spending',
      value: percentText(i.spendingOfIncome),
      unit: 'of income',
      note: `${money(i.spending)} out of ${money(i.income)} in`,
      color: SPENDING_COLOR,
    },
    {
      label: overspent ? 'Overspent' : 'Left over',
      value: percentText(i.leftOverOfIncome),
      unit: overspent ? 'of income' : 'saved',
      note: signedMoney(i.leftOver),
      color: overspent ? 'var(--neg)' : 'var(--pos)',
    },
  ];

  return (
    <Card title="Where the money goes" action={<CashFlowAdvice periodKey={period.key} label={period.label} variant="button" />} className="mb-4">
      {empty ? (
        <Empty>No money in or out in {period.label}.</Empty>
      ) : (
        <>
          {/* Two up on phones (QA 2026-12-18 C5): four full-width cards pushed everything else down. */}
          <div className="grid grid-cols-2 gap-2 sm:gap-3 lg:grid-cols-4">
            {stats.map((st) => (
              <div key={st.label} className="min-w-0 rounded-xl bg-surface-2 p-2.5 sm:p-3" style={{ borderLeft: `4px solid ${st.color}` }}>
                <p className="break-words text-xs font-medium text-muted">{st.label}</p>
                <p className="num mt-0.5 text-xl font-bold sm:text-2xl" style={st.label === 'Left over' || st.label === 'Overspent' ? { color: st.color } : undefined}>
                  {st.value} <span className="text-xs font-medium text-muted">{st.unit}</span>
                </p>
                <p className="mt-0.5 text-[11px] leading-tight text-muted">{st.note}</p>
              </div>
            ))}
          </div>

          <div className="mt-4">
            <div
              className="flex h-4 overflow-hidden rounded-full bg-surface-2"
              role="img"
              aria-label={`Of ${money(whole)}: fixed costs ${money(i.fixed)}, other spending ${money(i.variable)}, ${overspent ? 'overspent' : 'left over'} ${money(Math.abs(i.leftOver))}`}
            >
              <span style={{ width: width(i.fixed), background: FLAG_COLORS.fixed }} />
              <span style={{ width: width(i.variable), background: SPENDING_COLOR }} />
              {!overspent && <span style={{ width: width(i.leftOver), background: 'var(--pos)' }} />}
            </div>
            <ul className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted">
              <li className="flex items-center gap-1.5"><span className="size-2.5 rounded-sm" style={{ background: FLAG_COLORS.fixed }} aria-hidden />Fixed costs</li>
              <li className="flex items-center gap-1.5"><span className="size-2.5 rounded-sm" style={{ background: SPENDING_COLOR }} aria-hidden />Other spending</li>
              {!overspent && <li className="flex items-center gap-1.5"><span className="size-2.5 rounded-sm" style={{ background: 'var(--pos)' }} aria-hidden />Left over</li>}
              {overspent && <li className="font-medium text-neg">Spent {money(-i.leftOver)} more than came in</li>}
            </ul>
          </div>

          {shown.length > 0 && (
            <div className="mt-5">
              <p className="mb-1 flex justify-between px-2 text-xs font-semibold uppercase tracking-wide text-muted">
                <span>Spending by category</span>
                <span>% of spending · % of income</span>
              </p>
              <ul className="space-y-1">
                {shown.map((c) => (
                  <CategoryLine key={String(c.categoryId)} share={c} categories={categories} period={period} max={max} />
                ))}
              </ul>
              {restCents > 0 && (
                <details className="group mt-1">
                  <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-3 rounded-xl px-2 py-1 text-sm text-muted transition hover:bg-surface-2 [&::-webkit-details-marker]:hidden">
                    <span className="flex items-center gap-1.5">
                      <ChevronDown className="size-4 shrink-0 transition group-open:rotate-180" aria-hidden />
                      {rest.length} smaller categories
                    </span>
                    <span className="num shrink-0">
                      {money(restCents)} {percentText(i.spending > 0 ? restCents / i.spending : null)} · {percentText(i.income > 0 ? restCents / i.income : null)}
                    </span>
                  </summary>
                  <ul className="mt-1 space-y-1">
                    {rest.map((c) => (
                      <CategoryLine key={String(c.categoryId)} share={c} categories={categories} period={period} max={max} />
                    ))}
                  </ul>
                </details>
              )}
            </div>
          )}
        </>
      )}
    </Card>
  );
}

/** One category's line: its spending, share of spending and income, and a bar; links to its transactions. */
function CategoryLine({
  share: c,
  categories,
  period,
  max,
}: {
  share: CategoryShare;
  categories: Map<number, CategoryRow>;
  period: Period;
  max: number;
}) {
  const category = c.categoryId === null ? null : categories.get(c.categoryId);
  const href =
    c.categoryId === null
      ? `/transactions?view=review&from=${period.from}&to=${period.to}`
      : `/transactions?category=${c.categoryId}&from=${period.from}&to=${period.to}`;
  return (
    <li>
      <Link href={href} className="block rounded-xl px-2 py-2 transition hover:bg-surface-2">
        {/* Full names on up to two lines on a phone (polish 2026-12-18 C5); the amounts stay on one. */}
        <span className="flex items-start justify-between gap-3 text-sm">
          <span className="min-w-0 break-words">
            <span aria-hidden>{category?.emoji ?? '❔'}</span> {category ? categoryLabel(category, categories) : 'Needs a category'}
          </span>
          <span className="num shrink-0 whitespace-nowrap text-right">
            <span className="font-medium">{money(c.cents)}</span>{' '}
            <span className="text-muted">{percentText(c.ofSpending)} · {percentText(c.ofIncome)}</span>
          </span>
        </span>
        <span className="mt-1.5 block h-1.5 rounded-full bg-surface-2">
          <span className="block h-1.5 rounded-full" style={{ width: `${Math.max(2, (c.cents / max) * 100)}%`, background: SPENDING_COLOR }} />
        </span>
      </Link>
    </li>
  );
}
