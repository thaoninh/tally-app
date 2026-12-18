import { ArrowLeft } from 'lucide-react';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { Breakdown, type BreakdownSection } from '@/components/Breakdown';
import { EnteredRows } from '@/components/EnteredRows';
import { PageHeader } from '@/components/ui';
import { getDb } from '@/db';
import { amountTone, AREA_COLORS, FLAG_COLORS, money, shortDate, signedMoney, todayIso } from '@/lib/format';
import { splitEntered } from '@/lib/manual-entry';
import { periodFromParams, periodQuery } from '@/lib/periods';
import { ParamNote } from '@/components/ParamNote';
import { isTileKey, TILES } from '@/lib/tiles';
import { actualBasis } from '@/lib/basis';
import { FIXED_COSTS_DEFINITION } from '@/lib/fixed-costs';
import { requireUser } from '@/server/auth';
import { listCategories, listTransactions, scheduledTransactions } from '@/server/data';
import { scheduledLines } from '@/lib/scheduled';
import { ScheduledRows } from '@/components/ScheduledRows';
import { manualDeposits } from '@/server/income';
import { estimatedMortgagePayments } from '@/server/mortgage-payments';


export const metadata = { title: 'How this was calculated' };

export default async function DetailPage({
  searchParams,
}: {
  searchParams: Promise<{ t?: string; m?: string; y?: string }>;
}) {
  await requireUser();
  const params = await searchParams;
  if (!isTileKey(params.t)) notFound();
  const tile = TILES[params.t];
  const today = todayIso();
  const p = periodFromParams(params, today.slice(0, 7));
  const db = await getDb();
  const fetchRows = (kind: 'income' | 'expense') =>
    listTransactions(db, { flow: { area: tile.area ?? undefined, kind, flag: tile.flag }, from: p.period.from, to: p.period.to, today, limit: 5000 });
  const [categories, income, costs, allEstimated, allDeposits, later] = await Promise.all([
    listCategories(db),
    tile.net || tile.kind === 'income' ? fetchRows('income') : Promise.resolve([]),
    tile.net || tile.kind === 'expense' ? fetchRows('expense') : Promise.resolve([]),
    tile.net || tile.kind === 'expense' ? estimatedMortgagePayments(db, p.period.from, p.period.to, today) : Promise.resolve([]),
    (tile.net || tile.kind === 'income') && tile.area ? manualDeposits(db, p.period.from, p.period.to, today) : Promise.resolve([]),
    scheduledTransactions(db, p.period.from, p.period.to, today),
  ]);
  // Income you entered on the Income tab counts in its category's area.
  const deposits = allDeposits.filter((d) => d.area === tile.area);
  const depositCents = deposits.reduce((s, d) => s + d.cents, 0);
  // Mortgage payments added from the Mortgages tab count as fixed and recurring costs in their area.
  const estimated = allEstimated.filter((e) => tile.flag || e.area === tile.area);
  const estimatedCents = estimated.reduce((s, e) => s + e.cents, 0);
  const incomeCents = income.reduce((s, r) => s + r.amountCents, 0) + depositCents;
  const costCents = -costs.reduce((s, r) => s + r.amountCents, 0) + estimatedCents;
  // What you added by hand goes in the "you entered" cards, not with the bank's transactions (bug #22).
  const incomeRows = splitEntered(income);
  const costRows = splitEntered(costs);
  const enteredIncomeCents = incomeRows.entered.reduce((s, r) => s + r.amountCents, 0);
  const enteredCostCents = -costRows.entered.reduce((s, r) => s + r.amountCents, 0);
  const sections: BreakdownSection[] = [
    ...(tile.net || tile.kind === 'income' ? [{ title: 'Income', sign: 1 as const, rows: incomeRows.others }] : []),
    ...(tile.net || tile.kind === 'expense' ? [{ title: tile.net ? 'Costs' : 'Spending', sign: -1 as const, rows: costRows.others }] : []),
  ];
  const result = tile.net ? incomeCents - costCents : tile.kind === 'income' ? incomeCents : costCents;

  return (
    <>
      <Link href={`/cash-flow?${periodQuery(p)}`} className="mb-3 inline-flex items-center gap-1 text-sm font-medium text-accent">
        <ArrowLeft className="size-4" aria-hidden /> Cash flow
      </Link>
      <PageHeader title={tile.title} subtitle={`${p.period.label} · ${actualBasis(p.period, today)}`} />
      <ParamNote note={p.note} />
      <section className="card mb-4 border-t-4 p-4" style={{ borderTopColor: tile.area ? AREA_COLORS[tile.area] : FLAG_COLORS[tile.flag ?? 'fixed'] }}>
        {tile.net ? (
          <div className="grid grid-cols-[1fr_auto] gap-x-4 gap-y-1 text-sm sm:max-w-sm">
            <span className="text-muted">Income</span>
            <span className="num text-right font-medium text-pos">{money(incomeCents)}</span>
            <span className="text-muted">− Costs</span>
            <span className="num text-right font-medium">{money(costCents)}</span>
            <span className="border-t border-line pt-1 font-semibold">= Net</span>
            <span className={`num border-t border-line pt-1 text-right text-lg font-bold ${amountTone(result)}`} data-testid="detail-result">
              {signedMoney(result)}
            </span>
          </div>
        ) : (
          // Signed as its tile on Cash flow (polish 2026-12-18 A3): money in +$ green, money out -$ plain.
          <p className={`num text-3xl font-bold ${amountTone(tile.kind === 'income' ? result : -result)}`} data-testid="detail-result">
            {signedMoney(tile.kind === 'income' ? result : -result)}
          </p>
        )}
        <p className="mt-2 text-xs text-muted">
          {tile.flag
            ? tile.flag === 'fixed'
              ? `${FIXED_COSTS_DEFINITION} in ${p.period.label}, in any area`
              : `Every cost in ${p.period.label} you marked as recurring, in any area`
            : `Every transaction in ${p.period.label} filed under ${tile.net ? 'this area' : 'these categories'}`}
          . Transfers between your own accounts, hidden accounts and transactions you left out are not counted
          {tile.area === 'personal' ? '; money with no category counts here by whether it came in or went out' : ''}.
          Tap a transaction to change its category.
        </p>
      </section>
      <ScheduledRows lines={scheduledLines(later, tile)} className="card mb-4 p-4" />
      {(deposits.length > 0 || incomeRows.entered.length > 0) && (
        <section className="card mb-4 p-4" data-testid="income-entered">
          <h2 className="flex items-center justify-between text-sm font-semibold">
            <span>✍️ Income you entered</span>
            <span className="num whitespace-nowrap text-pos">{signedMoney(depositCents + enteredIncomeCents)}</span>
          </h2>
          <p className="mt-1 text-xs text-muted">
            {[
              incomeRows.entered.length > 0 && 'Income you added by hand (tap one to edit it).',
              deposits.length > 0 &&
                'Deposits from the recurring income on the Income tab, counted on each scheduled date because no matching deposit showed up in your accounts.',
            ]
              .filter(Boolean)
              .join(' ')}
          </p>
          <ul className="mt-2 divide-y divide-line">
            <EnteredRows rows={incomeRows.entered} categories={categories} sign={1} />
            {deposits.map((d) => (
              <li key={`${d.sourceId}-${d.date}`} className="flex items-center justify-between gap-3 py-2 text-sm">
                <span className="min-w-0">
                  <span className="block truncate font-medium">{d.name}</span>
                  <span className="block text-xs text-muted">Deposit {shortDate(d.date)}</span>
                </span>
                <span className="num shrink-0 font-semibold text-pos">+{money(d.cents)}</span>
              </li>
            ))}
          </ul>
          <Link href="/income" className="mt-2 inline-block text-xs font-medium text-accent">
            Manage income →
          </Link>
        </section>
      )}
      {costRows.entered.length > 0 && (
        <section className="card mb-4 p-4" data-testid="spending-entered">
          <h2 className="flex items-center justify-between text-sm font-semibold">
            <span>✍️ {tile.net ? 'Costs' : 'Spending'} you entered</span>
            <span className="num whitespace-nowrap">{signedMoney(-enteredCostCents)}</span>
          </h2>
          <p className="mt-1 text-xs text-muted">Expenses you added by hand. Tap one to edit it.</p>
          <ul className="mt-2 divide-y divide-line">
            <EnteredRows rows={costRows.entered} categories={categories} sign={-1} />
          </ul>
        </section>
      )}
      {estimated.length > 0 && (
        <section className="card mb-4 p-4">
          <h2 className="flex items-center justify-between text-sm font-semibold">
            <span>🏦 From your mortgages</span>
            <span className="num whitespace-nowrap">{signedMoney(-estimatedCents)}</span>
          </h2>
          <p className="mt-1 text-xs text-muted">
            These payments come from each mortgage's monthly payment (principal, interest and escrow) on the Mortgages tab. No matching payment
            showed up in your connected accounts, so Tally counts the scheduled one, as a fixed and recurring cost.
          </p>
          <ul className="mt-2 divide-y divide-line">
            {estimated.map((e) => (
              <li key={`${e.accountId}-${e.date}`} className="flex items-center justify-between gap-3 py-2 text-sm">
                <span className="min-w-0">
                  <span className="block truncate font-medium">{e.name}
                    {/mortgage|loan/i.test(e.name) ? '' : ' mortgage'} payment
                  </span>
                  <span className="block text-xs text-muted">
                    {[e.lender, `due ${shortDate(e.date)}`, e.area === 'rental' ? 'Business investment' : 'Personal'].filter(Boolean).join(' · ')}
                  </span>
                </span>
                <span className="num shrink-0 font-semibold">−{money(e.cents)}</span>
              </li>
            ))}
          </ul>
          <Link href="/mortgages" className="mt-2 inline-block text-xs font-medium text-accent">
            See your mortgages →
          </Link>
        </section>
      )}
      <Breakdown sections={sections} categories={categories} />
    </>
  );
}
