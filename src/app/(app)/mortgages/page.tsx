import { after } from 'next/server';
import { HomeValues } from '@/components/HomeValues';
import { MortgageButton } from '@/components/MortgageForm';
import { Card, Money, PageHeader } from '@/components/ui';
import { getDb } from '@/db';
import { propertiesOf } from '@/lib/categories';
import { money, shortDate, todayIso } from '@/lib/format';
import { requireUser } from '@/server/auth';
import { listCategories } from '@/server/data';
import { refreshHomeValues, rentcastUsage } from '@/server/homes';
import { listMortgages } from '@/server/loans';
import { rentcastConfigured } from '@/server/rentcast';

export const metadata = { title: 'Mortgages' };

function Stat({ label, cents, note, tint, tone = '' }: { label: string; cents: number; note?: string; tint: string; tone?: string }) {
  return (
    <div className={`rounded-2xl bg-gradient-to-br p-4 ${tint}`}>
      <p className="text-xs font-semibold opacity-80">{label}</p>
      <Money cents={cents} className={`mt-1 block whitespace-nowrap text-xl font-bold sm:text-2xl ${tone || 'text-ink'}`} />
      {note && <p className="mt-0.5 text-[11px] text-muted">{note}</p>}
    </div>
  );
}

export default async function MortgagesPage() {
  await requireUser();
  const db = await getDb();
  const today = todayIso();
  const [mortgages, categoryList, rentcast] = await Promise.all([listMortgages(db, today), listCategories(db), rentcastUsage(db)]);
  const properties = propertiesOf(categoryList).map((p) => ({ id: p.id, name: p.name }));
  const rentcastOn = rentcastConfigured();
  // Homes still waiting for values are fetched after this page is sent (same schedule and 48-request limit).
  if (rentcastOn && mortgages.some((m) => m.home?.address)) {
    after(() => refreshHomeValues(db).catch((error) => console.error('Home values failed', error)));
  }

  const shown = mortgages.filter((m) => !m.hidden);
  const owed = shown.reduce((s, m) => s + m.balanceCents, 0);
  const homes = shown.reduce((s, m) => s + (m.home?.valueCents ?? 0), 0);
  const monthly = shown.reduce((s, m) => s + m.paymentCents + m.escrowCents, 0);
  const interest = shown.reduce((s, m) => s + m.interestFullYearCents, 0);
  const next = shown.map((m) => m.nextPayment).sort()[0];

  return (
    <>
      <PageHeader
        title="Mortgages"
        subtitle="Balances, payments and home values"
        actions={<MortgageButton properties={properties} today={today} />}
      />
      {shown.length > 0 && (
        <div className="mb-4 grid grid-cols-[repeat(auto-fit,minmax(14.5rem,1fr))] gap-3">
          <Stat label="Owed today" cents={-owed} tone="text-neg" tint="from-rose-500/15 to-transparent text-rose-600 dark:text-rose-300" note={`${shown.length} mortgage${shown.length === 1 ? '' : 's'}`} />
          <Stat label="Home values" cents={homes} tint="from-sky-500/15 to-transparent text-sky-600 dark:text-sky-300" note="The value you chose for each" />
          <Stat
            label="Equity"
            cents={homes - owed}
            tone={homes - owed < 0 ? 'text-neg' : 'text-pos'}
            tint="from-emerald-500/15 to-transparent text-emerald-600 dark:text-emerald-300"
            note={homes > 0 ? `${Math.round(((homes - owed) / homes) * 100)}% of home values` : undefined}
          />
          <Stat
            label="Paid each month"
            cents={monthly}
            tint="from-violet-500/15 to-transparent text-violet-600 dark:text-violet-300"
            note={`${next ? `Next due ${shortDate(next)} · ` : ''}about ${money(interest)} interest in ${today.slice(0, 4)}`}
          />
        </div>
      )}
      <Card>
        {mortgages.length === 0 ? (
          <p className="text-sm text-muted">
            Add your mortgages by hand: no bank login, just the balance, rate and payment. Tally keeps the balance
            up to date from the payment schedule.
          </p>
        ) : (
          <ul className="divide-y divide-line">
            {mortgages.map((m) => (
              <li key={m.accountId} className="py-4">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="font-semibold">{m.name}</p>
                    <p className="text-xs text-muted">
                      {m.propertyName ? `Business investment · ${m.propertyName}` : 'Our home'}
                      {m.lender ? ` · ${m.lender}` : ''}
                    </p>
                  </div>
                  <div className="text-right">
                    <Money cents={-m.balanceCents} className="text-lg font-bold text-neg" />
                    <p className="text-xs text-muted">owed today (estimated)</p>
                  </div>
                </div>
                <dl className="mt-3 grid grid-cols-2 gap-2 text-sm sm:grid-cols-4">
                  <div className="rounded-xl bg-surface-2 p-2">
                    <dt className="text-xs text-muted">Rate</dt>
                    <dd className="font-semibold">{m.ratePercent}%</dd>
                  </div>
                  <div className="rounded-xl bg-surface-2 p-2">
                    <dt className="text-xs text-muted">Monthly payment</dt>
                    <dd className="num font-semibold">{money(m.paymentCents + m.escrowCents)}</dd>
                    {m.escrowCents > 0 && <dd className="text-[11px] text-muted">{money(m.paymentCents)} + {money(m.escrowCents)} escrow</dd>}
                  </div>
                  <div className="rounded-xl bg-surface-2 p-2">
                    <dt className="text-xs text-muted">Next payment</dt>
                    <dd className="font-semibold">{shortDate(m.nextPayment)}</dd>
                  </div>
                  <div className="rounded-xl bg-surface-2 p-2">
                    <dt className="text-xs text-muted">Paid off</dt>
                    <dd className="font-semibold">
                      {m.payoff ? new Intl.DateTimeFormat('en-US', { month: 'short', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${m.payoff.date}T00:00:00Z`)) : 'Payment too low'}
                    </dd>
                  </div>
                </dl>
                {m.home && <HomeValues home={m.home} rentcastOn={rentcastOn} usage={rentcast} />}
                <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
                  <p className="text-xs text-muted">
                    Interest in {today.slice(0, 4)}: <Money cents={m.interestThisYearCents} /> so far, about{' '}
                    <Money cents={m.interestFullYearCents} /> for the year · Balance entered {money(m.statementBalanceCents)} on{' '}
                    {shortDate(m.statementDate)}
                  </p>
                  <MortgageButton mortgage={m} properties={properties} today={today} />
                </div>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </>
  );
}
