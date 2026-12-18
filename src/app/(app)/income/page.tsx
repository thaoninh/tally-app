import Link from 'next/link';
import { EndDateEditor, IncomeAllSwitch, IncomeButton, IncomeSwitch, type IncomeCategoryOption } from '@/components/IncomeForm';
import { ManualEntryButton } from '@/components/ManualEntryForm';
import { Card, Money, PageHeader } from '@/components/ui';
import { getDb } from '@/db';
import { AREA_LABELS, shortDate, todayIso } from '@/lib/format';
import { actualBasis } from '@/lib/basis';
import { allSwitchPlan, expectedMonthlyLabel, isCounted, isExpired, switchedLine } from '@/lib/income-switch';
import { FREQUENCY_LABELS, incomeDates, MONTHLY_RULE, monthlyCents, monthlyTotal } from '@/lib/income';
import { monthPeriod } from '@/lib/periods';
import { summarize } from '@/lib/summary';
import { requireUser } from '@/server/auth';
import { flows, listCategories } from '@/server/data';
import { listIncomeSources } from '@/server/income';
import { manualEntryAccounts } from '@/server/manual-transactions';

export const metadata = { title: 'Income' };

const addDays = (iso: string, days: number) => new Date(Date.parse(`${iso}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);

export default async function IncomePage() {
  await requireUser();
  const db = await getDb();
  const today = todayIso();
  const month = monthPeriod(today.slice(0, 7));
  const [sources, categoryList, entryAccounts, monthRows] = await Promise.all([
    listIncomeSources(db),
    listCategories(db),
    manualEntryAccounts(db),
    flows(db, month.from, month.to),
  ]);
  // What actually counted as job income this month, the same number as Cash flow's Job income tile.
  const actualJob = summarize(monthRows).job;

  // Income categories, labeled by area (and by property for Business investment).
  const byId = new Map(categoryList.map((c) => [c.id, c]));
  const categories: IncomeCategoryOption[] = categoryList
    .filter((c) => c.kind === 'income' && c.area !== 'card_benefit')
    .map((c) => {
      const parent = c.parentId ? byId.get(c.parentId) : undefined;
      return { id: c.id, label: `${AREA_LABELS[c.area]} · ${parent ? `${parent.name} · ` : ''}${c.name}` };
    })
    .sort((a, b) => (a.label.startsWith('Job') === b.label.startsWith('Job') ? a.label.localeCompare(b.label) : a.label.startsWith('Job') ? -1 : 1));
  const defaultCategoryId = categoryList.find((c) => c.kind === 'income' && c.area === 'job' && c.name === 'Paycheck')?.id ?? categories[0]?.id ?? null;

  const counted = sources.filter((s) => isCounted(s, today));
  const monthly = monthlyTotal(counted);
  // Built from the same "counted" rule as the header, so "Turn all off" shows exactly while something counts.
  const allPlan = allSwitchPlan(sources, today);
  const timeZone = process.env.TZ_HOUSEHOLD ?? 'America/Los_Angeles';

  return (
    <>
      <PageHeader
        title="Income"
        subtitle="Income you enter by hand, for deposits Tally can't see"
        actions={
          <>
            {allPlan && <IncomeAllSwitch plan={allPlan} />}
            {/* A single deposit (a bonus, a paycheck that came early) rather than a schedule (bug #29). */}
            <ManualEntryButton accounts={entryAccounts} categories={categoryList} today={today} kind="income" label="One-time income" />
            <IncomeButton categories={categories} defaultCategoryId={defaultCategoryId} today={today} />
          </>
        }
      />
      {sources.length > 0 && (
        <div className="mb-4 rounded-2xl bg-gradient-to-br from-emerald-500/15 to-transparent p-4 text-emerald-700 dark:text-emerald-300">
          <p className="text-xs font-semibold opacity-80">{expectedMonthlyLabel(counted)}</p>
          <Money cents={monthly} className="mt-1 block text-2xl font-bold text-pos" />
          <p className="mt-0.5 text-[11px] text-muted">
            From {counted.length} of {sources.length} source{sources.length === 1 ? '' : 's'} (counting only those on and not expired). Not what came in:
            for that, see Cash flow.
          </p>
          {/* How this was calculated, like Cash flow's drill-down. */}
          <details className="group mt-2 text-ink">
            <summary className="flex min-h-11 cursor-pointer list-none items-center text-xs font-semibold text-accent [&::-webkit-details-marker]:hidden">
              How this was calculated
            </summary>
            <ul className="divide-y divide-line rounded-xl bg-surface/70 px-3 text-xs">
              {counted.map((s) => (
                <li key={s.id} className="flex items-center justify-between gap-3 py-2">
                  <span className="min-w-0">
                    <span className="block truncate font-medium">{s.name}</span>
                    <span className="block text-muted">
                      <Money cents={s.amountCents} /> × {MONTHLY_RULE[s.frequency]}
                    </span>
                  </span>
                  <Money cents={monthlyCents(s.amountCents, s.frequency)} className="shrink-0 font-semibold" />
                </li>
              ))}
              <li className="flex items-center justify-between gap-3 py-2 font-semibold">
                <span>= Per month</span>
                <Money cents={monthly} />
              </li>
            </ul>
            <p className="mt-2 text-[11px] text-muted">
              Every 2 weeks is 26 paychecks a year, so a month averages 26 ÷ 12 ≈ 2.17 of them; twice a month is exactly 2. Each line is
              rounded to the cent, then added.
            </p>
          </details>
          <p className="mt-2 border-t border-emerald-500/20 pt-2 text-xs text-muted">
            Job income that actually came in, {actualBasis(month, today).replace(/^Actual, /, '')}:{' '}
            <Link href={`/cash-flow/detail?t=job&m=${month.key}`} className="font-semibold text-accent">
              <Money cents={actualJob} /> →
            </Link>
          </p>
        </div>
      )}
      <Card>
        {sources.length === 0 ? (
          <p className="text-sm text-muted">
            Add each paycheck that's deposited somewhere Tally can't connect, such as yours and your husband's: the amount, how often it
            comes, and when it ends (or never). Each deposit then counts in Cash flow and shows in Upcoming. Turn one off any time.
          </p>
        ) : (
          <ul className="divide-y divide-line">
            {sources.map((s) => {
              const expired = isExpired(s, today);
              const switched = switchedLine(s, timeZone);
              const next = s.enabled && !expired ? incomeDates(s, today, addDays(today, 400))[0] : undefined;
              return (
                <li key={s.id} className={`py-4 ${s.enabled ? '' : 'opacity-60'}`}>
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="font-semibold">{s.name}</p>
                      <p className="text-xs text-muted">
                        {FREQUENCY_LABELS[s.frequency]} · {s.categoryName ? `${AREA_LABELS[s.area]} · ${s.categoryName}` : 'No category'} · since{' '}
                        {shortDate(s.startDate)}
                      </p>
                      {switched && <p className="text-xs text-muted">{switched}</p>}
                    </div>
                    <div className="flex items-center gap-3">
                      <Money cents={s.amountCents} className="text-lg font-bold text-pos" />
                      <IncomeSwitch key={`${s.id}-${s.enabled}`} source={s} />
                    </div>
                  </div>
                  <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
                    <EndDateEditor source={s} />
                    <div className="flex items-center gap-3">
                      <span className="text-xs text-muted">
                        {!s.enabled ? 'Off: not counted' : expired ? `Expired ${shortDate(s.endDate!)}` : next ? `Next ${shortDate(next)}` : 'No more deposits'}
                      </span>
                      <IncomeButton source={s} categories={categories} defaultCategoryId={defaultCategoryId} today={today} />
                    </div>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </Card>
      <p className="mt-3 text-xs text-muted">
        Each deposit counts in{' '}
        <Link href="/cash-flow" className="text-accent">
          Cash flow
        </Link>{' '}
        on its date, up to today, as recurring income. If the same deposit (within 1% of the amount, 5 days of the date) shows up in a
        connected account, Tally counts that one instead, so nothing is counted twice.
      </p>
    </>
  );
}
