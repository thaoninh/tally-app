import Link from 'next/link';
import { EndDateEditor, IncomeAllSwitch, IncomeButton, IncomeSwitch, type IncomeCategoryOption } from '@/components/IncomeForm';
import { ManualEntryButton } from '@/components/ManualEntryForm';
import { Card, Money, PageHeader } from '@/components/ui';
import { getDb } from '@/db';
import { AREA_LABELS, shortDate, todayIso } from '@/lib/format';
import { FREQUENCY_LABELS, incomeDates, PER_YEAR } from '@/lib/income';
import { requireUser } from '@/server/auth';
import { listCategories } from '@/server/data';
import { listIncomeSources } from '@/server/income';
import { manualEntryAccounts } from '@/server/manual-transactions';

export const metadata = { title: 'Income' };

const addDays = (iso: string, days: number) => new Date(Date.parse(`${iso}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);

export default async function IncomePage() {
  await requireUser();
  const db = await getDb();
  const today = todayIso();
  const [sources, categoryList, entryAccounts] = await Promise.all([listIncomeSources(db), listCategories(db), manualEntryAccounts(db)]);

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

  const active = (s: (typeof sources)[number]) => s.enabled && (!s.endDate || s.endDate >= today);
  const monthly = sources.filter(active).reduce((sum, s) => sum + Math.round((s.amountCents * PER_YEAR[s.frequency]) / 12), 0);
  const anyOn = sources.some((s) => s.enabled);

  return (
    <>
      <PageHeader
        title="Income"
        subtitle="Income you enter by hand, for deposits Tally can't see"
        actions={
          <>
            {sources.length > 0 && <IncomeAllSwitch anyOn={anyOn} />}
            {/* A single deposit (a bonus, a paycheck that came early) rather than a schedule (bug #29). */}
            <ManualEntryButton accounts={entryAccounts} categories={categoryList} today={today} kind="income" label="One-time income" />
            <IncomeButton categories={categories} defaultCategoryId={defaultCategoryId} today={today} />
          </>
        }
      />
      {sources.length > 0 && (
        <div className="mb-4 rounded-2xl bg-gradient-to-br from-emerald-500/15 to-transparent p-4 text-emerald-700 dark:text-emerald-300">
          <p className="text-xs font-semibold opacity-80">About each month</p>
          <Money cents={monthly} className="mt-1 block text-2xl font-bold text-pos" />
          <p className="mt-0.5 text-[11px] text-muted">
            From {sources.filter(active).length} of {sources.length} source{sources.length === 1 ? '' : 's'} that are on and not expired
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
              const expired = Boolean(s.endDate && s.endDate < today);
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
