import { ArrowDownLeft, ArrowUpRight, ChevronLeft, ChevronRight } from 'lucide-react';
import Link from 'next/link';
import { CashFlowChart, type MonthBar } from '@/components/Charts';
import { CashFlowAdvice } from '@/components/CashFlowAdvice';
import { CashFlowInsights } from '@/components/CashFlowInsights';
import { Card, Empty, Money, PageHeader } from '@/components/ui';
import { ParamNote } from '@/components/ParamNote';
import { getDb } from '@/db';
import type { Area } from '@/db/schema';
import { categoryLabel, propertiesOf } from '@/lib/categories';
import { amountTone, AREA_COLORS, money, signedMoney, todayIso } from '@/lib/format';
import { monthPeriod, periodFromParams, shiftMonth, trailingMonths, type Period } from '@/lib/periods';
import { cashFlowInsights } from '@/lib/cashflow-insights';
import { actualBasis } from '@/lib/basis';
import { FIXED_COSTS_DEFINITION } from '@/lib/fixed-costs';
import { parseReportQuery, reportDetailHref } from '@/lib/report';
import { areaTiles, byCategory, subsetTiles, summarize } from '@/lib/summary';
import type { TileKey } from '@/lib/tiles';
import { requireUser } from '@/server/auth';
import { flows, listAccounts, listCategories, scheduledTransactions, type CategoryRow, type FlowRow } from '@/server/data';
import { scheduledLines } from '@/lib/scheduled';
import { ScheduledRows } from '@/components/ScheduledRows';
import { listMortgages } from '@/server/loans';

export const metadata = { title: 'Cash flow' };

const SERIES: { key: string; label: string; color: string; stack: 'in' | 'out' }[] = [
  { key: 'job', label: 'Job income', color: AREA_COLORS.job, stack: 'in' },
  { key: 'rentalIn', label: 'Investment property income', color: AREA_COLORS.rental, stack: 'in' },
  { key: 'businessIn', label: 'Business income', color: AREA_COLORS.business, stack: 'in' },
  { key: 'benefits', label: 'Card benefits', color: AREA_COLORS.card_benefit, stack: 'in' },
  { key: 'otherIn', label: 'Other income', color: '#94a3b8', stack: 'in' },
  { key: 'personal', label: 'Personal spending', color: '#f43f5e', stack: 'out' },
  { key: 'rentalOut', label: 'Investment property costs', color: '#fb923c', stack: 'out' },
  { key: 'businessOut', label: 'Business expenses', color: '#e879f9', stack: 'out' },
];

function CategoryLines({
  rows,
  categories,
  period,
  color,
  emptyText,
  typeOnly = false,
}: {
  rows: FlowRow[];
  categories: Map<number, CategoryRow>;
  period: Period;
  color: string;
  emptyText: string;
  /** Show just the type name (the property is already the heading); its money in and out carry their signs. */
  typeOnly?: boolean;
}) {
  const lines = byCategory(rows)
    .filter((l) => l.cents !== 0)
    // Money in first, then costs, each largest first.
    .sort((a, b) => Number(a.cents < 0) - Number(b.cents < 0) || Math.abs(b.cents) - Math.abs(a.cents));
  if (lines.length === 0) return <Empty>{emptyText}</Empty>;
  const max = Math.max(...lines.map((l) => Math.abs(l.cents)));
  return (
    <ul className="space-y-1">
      {lines.map((line) => {
        const category = line.categoryId === null ? null : categories.get(line.categoryId);
        const href =
          line.categoryId === null
            ? `/transactions?view=review&from=${period.from}&to=${period.to}`
            : `/transactions?category=${line.categoryId}&from=${period.from}&to=${period.to}`;
        return (
          <li key={String(line.categoryId)}>
            <Link href={href} className="block rounded-xl px-2 py-2 transition hover:bg-surface-2">
              {/* Full names on up to two lines on a phone (polish 2026-12-18 C5); the amount stays on one. */}
              <span className="flex items-start justify-between gap-3 text-sm">
                <span className="min-w-0 break-words">
                  <span aria-hidden>{category?.emoji ?? '❔'}</span>{' '}
                  {category ? (typeOnly ? category.name : categoryLabel(category, categories)) : 'Needs a category'}
                </span>
                <Money cents={line.cents} signed={typeOnly} colored={typeOnly} className="shrink-0 whitespace-nowrap font-medium" />
              </span>
              <span className="mt-1.5 block h-1.5 rounded-full bg-surface-2">
                <span className="block h-1.5 rounded-full" style={{ width: `${Math.max(2, (Math.abs(line.cents) / max) * 100)}%`, background: color }} />
              </span>
            </Link>
          </li>
        );
      })}
    </ul>
  );
}

export default async function CashFlowPage({ searchParams }: { searchParams: Promise<{ m?: string; y?: string }> }) {
  await requireUser();
  const params = await searchParams;
  const thisMonth = todayIso().slice(0, 7);
  // One shared reader for ?m= and ?y=: a month that doesn't exist shows this month with a note.
  const { yearMode, month, year, period, note } = periodFromParams(params, thisMonth);
  const chartMonths = yearMode
    ? Array.from({ length: 12 }, (_, i) => `${year}-${String(i + 1).padStart(2, '0')}`).filter((m, i) => i === 0 || m <= thisMonth)
    : trailingMonths(month, 12);

  const db = await getDb();
  const today = todayIso();
  const [rows, chartRows, categoryList, accounts, mortgages, later] = await Promise.all([
    flows(db, period.from, period.to, today),
    flows(db, `${chartMonths[0]}-01`, monthPeriod(chartMonths.at(-1)!).to, today),
    listCategories(db),
    listAccounts(db),
    listMortgages(db),
    scheduledTransactions(db, period.from, period.to, today),
  ]);
  const categories = new Map(categoryList.map((c) => [c.id, c]));
  const properties = propertiesOf(categoryList);
  const s = summarize(rows);
  const basis = actualBasis(period, today);
  const insights = cashFlowInsights(rows);
  const pick = (kind: 'income' | 'expense', area: Area) => rows.filter((r) => r.kind === kind && r.area === area);

  const chart: MonthBar[] = chartMonths.map((m) => {
    const x = summarize(chartRows.filter((r) => r.month === m));
    return {
      month: m,
      job: x.job,
      rentalIn: x.rentalIncome,
      businessIn: x.businessIncome,
      benefits: x.benefits,
      otherIn: x.otherIncome,
      personal: x.personal,
      rentalOut: x.rentalCosts,
      businessOut: x.business,
    };
  });

  const benefitRows = pick('income', 'card_benefit');
  const cards = [...new Set(benefitRows.map((r) => r.accountId))].map((accountId) => {
    const list = benefitRows.filter((r) => r.accountId === accountId);
    return {
      accountId,
      name: accounts.find((a) => a.id === accountId)?.name ?? 'Card',
      total: list.reduce((sum, r) => sum + r.cents, 0),
      lines: byCategory(list),
    };
  }).sort((a, b) => b.total - a.total);

  const prev = yearMode ? `?y=${year - 1}` : `?m=${shiftMonth(month, -1)}`;
  const next = yearMode ? `?y=${year + 1}` : `?m=${shiftMonth(month, 1)}`;
  const atEnd = yearMode ? year >= Number(thisMonth.slice(0, 4)) : month >= thisMonth;

  // Mortgage payments Tally added from the Mortgages tab (no matching bank payment found).
  const fromMortgages = rows.filter((r) => r.fromMortgage);
  const mortgageCents = (area?: Area) => fromMortgages.filter((r) => area === undefined || r.area === area).reduce((sum, r) => sum + r.cents, 0);
  const mortgageNote = (area?: Area) => {
    const cents = mortgageCents(area);
    return cents > 0 ? `Includes ${money(cents)} in mortgage payments` : undefined;
  };
  // Deposits Tally added from the Income tab (no matching deposit found).
  const incomeNote = (area: Area) => {
    const cents = rows.filter((r) => r.fromIncome && r.area === area).reduce((sum, r) => sum + r.cents, 0);
    return cents > 0 ? `Includes ${money(cents)} you entered on the Income tab` : undefined;
  };
  const withNote = (...notes: (string | undefined)[]) => notes.filter(Boolean).join(' · ') || undefined;
  // The area tiles are Home's month lines (`areaTiles`): every kind of money in and out, so they add up
  // to Left over. Money out shows as a positive amount on a red tile; the net tile keeps its sign.
  const notes: Partial<Record<TileKey, string | undefined>> = {
    job: withNote(basis, incomeNote('job')),
    rental: withNote(`${money(s.rentalIncome)} income − ${money(s.rentalCosts)} costs`, mortgageNote('rental'), incomeNote('rental')),
    'business-income': incomeNote('business'),
    'other-income': incomeNote('personal'),
    personal: mortgageNote('personal'),
  };
  // Signed, as on Home: money in +$ (green), money out -$ (plain), so the tiles read as a sum.
  const tiles = areaTiles(s).map((l) => ({ t: l.tile, label: l.label, cents: l.cents, note: notes[l.tile] }));
  const share = (cents: number) => (s.spending > 0 ? `${Math.round((cents / s.spending) * 100)}% of spending` : undefined);
  // Fixed and recurring costs are part of the spending above, not more of it (polish 2026-12-18 A2):
  // they sit apart, under "Of which", and say they're already counted.
  const ofWhich = subsetTiles(s).map((l) =>
    l.tile === 'fixed'
      ? {
          t: l.tile,
          label: l.label,
          cents: l.cents,
          color: l.color,
          title: `${FIXED_COSTS_DEFINITION}.`,
          note: withNote(`Variable ${money(s.spending - s.fixed)} · ${share(s.fixed) ?? 'no spending'}`, mortgageNote(), l.alsoRecurring ? 'Also all your recurring costs' : undefined),
        }
      : { t: l.tile, label: l.label, cents: l.cents, color: l.color, title: 'Costs marked as repeating on a schedule, plus estimated mortgage payments.', note: withNote(share(s.recurring), mortgageNote()) },
  );
  // The three numbers that matter most, first (QA finding 24). Each opens the rows behind it. Signed
  // like Home's month card: in +, out −, and Left over red with its minus sign when it's below zero.
  const reportQuery = parseReportQuery({ range: 'custom', from: period.from, to: period.to < today ? period.to : today }, today);
  const lead = [
    { label: 'Income', cents: s.income, href: reportDetailHref(reportQuery, 'income') },
    { label: 'Spending', cents: -s.spending, href: reportDetailHref(reportQuery, 'expense') },
    { label: 'Left over', cents: s.net, warn: true, href: `/reports?range=custom&from=${reportQuery.from}&to=${reportQuery.to}` },
  ];
  const leadBorder = (cents: number, warn = false) => (cents === 0 ? 'var(--line)' : cents > 0 ? 'var(--pos)' : warn ? 'var(--neg)' : 'var(--ink)');
  const detailHref = (t: string) => `/cash-flow/detail?t=${t}&${yearMode ? `y=${year}` : `m=${month}`}`;

  return (
    <>
      <PageHeader
        title="Cash flow"
        subtitle="Transfers between your accounts and card payments are not counted."
        actions={
          <div className="flex items-center gap-1 rounded-xl border border-line bg-surface p-1">
            <Link href={`?m=${month}`} aria-pressed={!yearMode} className="rounded-lg px-3 py-1.5 text-sm font-medium text-muted aria-pressed:bg-accent-soft aria-pressed:text-accent">
              Month
            </Link>
            <Link href={`?y=${year}`} aria-pressed={yearMode} className="rounded-lg px-3 py-1.5 text-sm font-medium text-muted aria-pressed:bg-accent-soft aria-pressed:text-accent">
              Year
            </Link>
          </div>
        }
      />
      <ParamNote note={note} />

      <div className="mb-4 flex items-center justify-between">
        <Link href={prev} aria-label="Previous" className="rounded-xl p-2 text-muted hover:bg-surface"><ChevronLeft className="size-5" /></Link>
        <div className="text-center">
          <h2 className="text-lg font-semibold">{period.label}</h2>
          <p className="text-xs text-muted" data-testid="period-basis">{basis}</p>
        </div>
        {atEnd ? <span className="size-9" /> : <Link href={next} aria-label="Next" className="rounded-xl p-2 text-muted hover:bg-surface"><ChevronRight className="size-5" /></Link>}
      </div>

      <div className="mb-3 grid grid-cols-3 gap-2 sm:gap-3">
        {lead.map((l) => (
          <Link
            key={l.label}
            href={l.href}
            aria-label={`${l.label}: ${signedMoney(l.cents)}${l.warn && l.cents < 0 ? ', overspent' : ''}. See how this was calculated`}
            className="card block min-w-0 border-t-4 px-2 py-2.5 transition hover:shadow-md sm:p-4"
            style={{ borderTopColor: leadBorder(l.cents, l.warn) }}
          >
            <p className="truncate text-xs font-medium text-muted">{l.label}</p>
            {/* The whole amount, never "-$9,726…" (QA 2026-12-18): on a phone the size follows the
                screen's width so three tiles of "-$9,999.99" fit side by side down to 320px. */}
            <p className={`num mt-0.5 whitespace-nowrap text-[length:min(1rem,3.75vw)] font-bold tracking-tight sm:text-2xl sm:tracking-normal ${amountTone(l.cents, { warn: l.warn })}`} data-testid={`lead-${l.label}`}>
              {signedMoney(l.cents, { hero: true })}
            </p>
            {l.warn && l.cents < 0 && <p className="truncate text-[11px] font-medium text-neg">Overspent</p>}
          </Link>
        ))}
      </div>

      <ScheduledRows lines={scheduledLines(later)} className="card mb-3 p-3" />

      {/* The area tiles add up to Left over (`areaTiles`); cards with nothing in this period are left out. */}
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-[repeat(auto-fit,minmax(10.5rem,1fr))] sm:gap-3" data-testid="area-tiles">
        {tiles.map((t) => {
          const direction = t.cents > 0 ? 'in' : 'out';
          return (
            <Link
              key={t.t}
              href={detailHref(t.t)}
              aria-label={`${t.label}: ${signedMoney(t.cents)}, money ${direction}. See the transactions`}
              className="card group block h-full border-t-4 p-3 transition hover:shadow-md sm:p-4"
              style={
                direction === 'in'
                  ? { background: 'color-mix(in srgb, var(--pos) 10%, var(--surface))', borderTopColor: 'var(--pos)' }
                  : { borderTopColor: 'var(--muted)' }
              }
            >
              <p className="flex items-start justify-between gap-1 text-xs font-medium text-muted">
                <span className="flex min-w-0 items-start gap-1">
                  {direction === 'in' ? (
                    <ArrowDownLeft className="mt-px size-3.5 shrink-0 text-pos" aria-hidden />
                  ) : (
                    <ArrowUpRight className="mt-px size-3.5 shrink-0" aria-hidden />
                  )}
                  <span className="break-words">{t.label}</span>
                </span>
                <ChevronRight className="size-3.5 shrink-0 opacity-50 transition group-hover:opacity-100" aria-hidden />
              </p>
              <p className={`num mt-1 whitespace-nowrap text-base font-bold sm:text-xl ${amountTone(t.cents)}`} data-testid={`tile-${t.label}`}>
                {signedMoney(t.cents)}
              </p>
              {t.note && <p className="mt-0.5 text-[11px] leading-tight text-muted">{t.note}</p>}
            </Link>
          );
        })}
      </div>
      {tiles.length > 0 && (
        <p className="mb-4 mt-2 flex flex-wrap justify-end gap-x-1 px-1 text-xs text-muted" data-testid="tiles-sum">
          These add up to Left over: <Money cents={s.net} signed colored warn className="font-semibold" />
        </p>
      )}

      {ofWhich.length > 0 && (
        <section aria-labelledby="of-which" className="mb-4 rounded-2xl border border-dashed border-line p-2 sm:p-3" data-testid="of-which">
          <h3 id="of-which" className="mb-2 px-1 text-xs text-muted">
            <span className="font-semibold uppercase tracking-wide">Of which</span> · part of the money out above, already counted. Don’t add these.
          </h3>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-[repeat(auto-fit,minmax(10.5rem,1fr))] sm:gap-3">
            {ofWhich.map((t) => (
              // The star is a button, so it sits beside the tile's link rather than inside it.
              <div key={t.t} className="relative">
                <Link
                  href={detailHref(t.t)}
                  aria-label={`${t.label}: ${signedMoney(t.cents)}, part of the money out above and already counted in it, so don’t add it. See the transactions`}
                  title={t.title}
                  className="group block h-full rounded-2xl border-l-4 bg-surface-2 p-3 transition hover:shadow-md sm:p-4"
                  style={{ borderLeftColor: t.color }}
                >
                  <p className="flex items-start justify-between gap-1 text-xs font-medium text-muted">
                    <span className="break-words">{t.label}</span>
                    <ChevronRight className="size-3.5 shrink-0 opacity-50 transition group-hover:opacity-100" aria-hidden />
                  </p>
                  <p className={`num mt-1 whitespace-nowrap text-base font-bold sm:text-xl ${amountTone(t.cents)}`} data-testid={`tile-${t.label}`}>
                    {signedMoney(t.cents)}
                  </p>
                  {t.note && <p className="mt-0.5 text-[11px] leading-tight text-muted">{t.note}</p>}
                </Link>
                {t.t === 'fixed' && <CashFlowAdvice periodKey={period.key} label={period.label} />}
              </div>
            ))}
          </div>
        </section>
      )}

      <CashFlowInsights insights={insights} categories={categories} period={period} />

      <Card title={yearMode ? `${year} by month` : 'Last 12 months'} className="mb-4">
        <p className="mb-3 text-sm">
          In <Money cents={s.income} signed colored className="font-semibold" /> · Out <Money cents={-s.spending} signed colored className="font-semibold" /> · Left over{' '}
          <Money cents={s.net} signed colored warn className="font-semibold" />
          <span className="text-muted"> ({period.label})</span>
        </p>
        <CashFlowChart data={chart} series={SERIES} />
        <div className="mt-3 grid gap-2 text-xs text-muted sm:grid-cols-2">
          <ul className="flex flex-wrap gap-x-4 gap-y-1">
            <li className="w-full font-semibold text-pos">Income ↑</li>
            {SERIES.filter((x) => x.stack === 'in').map((x) => (
              <li key={x.key} className="flex items-center gap-1.5">
                <span className="size-2.5 rounded-sm" style={{ background: x.color }} aria-hidden />
                {x.label}
              </li>
            ))}
          </ul>
          <ul className="flex flex-wrap gap-x-4 gap-y-1">
            <li className="w-full font-semibold text-neg">Spending ↓</li>
            {SERIES.filter((x) => x.stack === 'out').map((x) => (
              <li key={x.key} className="flex items-center gap-1.5">
                <span className="size-2.5 rounded-sm" style={{ background: x.color }} aria-hidden />
                {x.label}
              </li>
            ))}
            <li className="flex items-center gap-1.5">
              <span className="h-0.5 w-4 rounded bg-ink" aria-hidden />
              Left over (net)
            </li>
          </ul>
        </div>
      </Card>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <Card title="Income">
          {(['job', 'rental', 'business', 'card_benefit', 'personal'] as const).map((area) => {
            const list = pick('income', area);
            if (list.length === 0) return null;
            const label = { job: 'Job', rental: 'Business investment', business: 'Business', card_benefit: 'Credit card benefits', personal: 'Other income' }[area];
            return (
              <div key={area} className="mb-3">
                <p className="mb-1 flex justify-between px-2 text-xs font-semibold uppercase tracking-wide text-muted">
                  <span>{label}</span>
                  <Money cents={list.reduce((sum, r) => sum + r.cents, 0)} />
                </p>
                <CategoryLines rows={list} categories={categories} period={period} color={AREA_COLORS[area]} emptyText="" />
              </div>
            );
          })}
          {s.income === 0 && <Empty>No income in {period.label}.</Empty>}
          <p className="mt-2 px-2 text-xs text-muted">
            {rows.some((r) => r.fromIncome)
              ? `Includes ${money(rows.filter((r) => r.fromIncome).reduce((sum, r) => sum + r.cents, 0))} from income you entered by hand, counted on each deposit's date because no matching deposit showed up in your accounts. `
              : 'A paycheck goes to a bank Tally can’t connect? '}
            <Link href="/income" className="font-medium text-accent">
              {rows.some((r) => r.fromIncome) ? 'Manage income →' : 'Add it on the Income tab →'}
            </Link>
          </p>
        </Card>

        {/* Money in and out together, so every amount carries its sign: in +$ green, out -$ plain (polish 2026-12-18 A3). */}
        <Card title="Business investment" action={<Money cents={s.rentalNet} signed colored className="font-semibold" />}>
          {properties.length === 0 && <Empty>No investment properties yet. Add one in Settings.</Empty>}
          <div className="space-y-5">
            {properties.map((p) => {
              const rowsFor = (kind: 'income' | 'expense') =>
                rows.filter((r) => r.kind === kind && r.categoryId !== null && categories.get(r.categoryId)?.parentId === p.id);
              const income = rowsFor('income').reduce((sum, r) => sum + r.cents, 0);
              const costs = rowsFor('expense').reduce((sum, r) => sum + r.cents, 0);
              return (
                <div key={p.id}>
                  <p className="mb-2 flex items-start justify-between gap-3 px-2 text-sm font-semibold">
                    <span className="min-w-0 break-words">
                      <span aria-hidden>{p.emoji}</span> {p.name}
                    </span>
                    <Money cents={income - costs} signed colored className="shrink-0 whitespace-nowrap" />
                  </p>
                  {mortgages
                    .filter((m) => m.propertyId === p.id)
                    .map((m) => (
                      <p key={m.accountId} className="mb-2 px-2 text-xs text-muted">
                        {m.name}: <Money cents={m.balanceCents} className="font-medium text-ink" /> owed at {m.ratePercent}% ·{' '}
                        <Money cents={m.paymentCents + m.escrowCents} />/month
                        {fromMortgages.some((r) => r.accountId === m.accountId) && ' · payment counted from this mortgage, since no bank payment was found'}
                        {m.home && m.home.valueCents > 0 && (
                          <>
                            {' · '}value <Money cents={m.home.valueCents} /> · equity{' '}
                            <Money cents={m.home.equityCents} className="font-medium text-ink" />
                          </>
                        )}
                      </p>
                    ))}
                  <div className="mb-2 grid grid-cols-3 gap-2 text-center">
                    <div className="rounded-xl bg-surface-2 p-2"><p className="text-xs text-muted">Income</p><Money cents={income} signed colored className="font-semibold" /></div>
                    <div className="rounded-xl bg-surface-2 p-2"><p className="text-xs text-muted">Costs</p><Money cents={-costs} signed colored className="font-semibold" /></div>
                    <div className="rounded-xl bg-surface-2 p-2"><p className="text-xs text-muted">Net</p><Money cents={income - costs} signed colored className="font-semibold" /></div>
                  </div>
                  <CategoryLines
                    rows={[...rowsFor('income'), ...rowsFor('expense').map((r) => ({ ...r, cents: -r.cents }))]}
                    categories={categories}
                    period={period}
                    color={AREA_COLORS.rental}
                    emptyText={`Nothing filed under ${p.name} in ${period.label}.`}
                    typeOnly
                  />
                </div>
              );
            })}
          </div>
        </Card>

        <Card title="Credit card benefits" action={<Money cents={s.benefits} className="font-semibold" />}>
          {cards.length === 0 ? (
            <Empty>No statement credits, points or cash back in {period.label}.</Empty>
          ) : (
            <div className="space-y-4">
              {cards.map((card) => (
                <div key={card.accountId}>
                  <p className="mb-1 flex justify-between px-2 text-sm font-semibold">
                    <span>{card.name}</span>
                    <Money cents={card.total} />
                  </p>
                  <ul>
                    {card.lines.map((line) => {
                      const c = line.categoryId === null ? null : categories.get(line.categoryId);
                      return (
                        <li key={String(line.categoryId)}>
                          <Link
                            href={`/transactions?category=${line.categoryId}&account=${card.accountId}&from=${period.from}&to=${period.to}`}
                            className="flex justify-between rounded-xl px-2 py-1.5 text-sm text-muted hover:bg-surface-2"
                          >
                            <span>{c?.emoji} {c?.name}</span>
                            <Money cents={line.cents} />
                          </Link>
                        </li>
                      );
                    })}
                  </ul>
                </div>
              ))}
            </div>
          )}
        </Card>

        <Card title="Business expenses" action={<Money cents={s.business} className="font-semibold" />}>
          <CategoryLines
            rows={pick('expense', 'business')}
            categories={categories}
            period={period}
            color={AREA_COLORS.business}
            emptyText="No business expenses. Tap a transaction and pick a business category."
          />
        </Card>

        <Card title="Personal spending" action={<Money cents={s.personal} className="font-semibold" />} className="lg:col-span-2">
          <CategoryLines rows={pick('expense', 'personal')} categories={categories} period={period} color="#64748b" emptyText={`No spending in ${period.label}.`} />
        </Card>
      </div>
    </>
  );
}
