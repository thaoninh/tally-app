import { notFound } from 'next/navigation';
import { GettingStartedList } from '@/components/GettingStarted';
import { PageHeader } from '@/components/ui';
import { getDb } from '@/db';
import { appName } from '@/lib/app-name';
import { aboutMinutes } from '@/lib/getting-started';
import { requireUser } from '@/server/auth';
import { appAddress, gettingStarted, googleRedirectUri, plaidRedirectUri } from '@/server/self-host';
import { isSelfHosted } from '@/server/setup-key';

export const metadata = { title: 'Getting started' };

/** What the app does, for a household that just installed it (bug #34). */
const TOUR: { title: string; text: string }[] = [
  { title: 'Home', text: 'Net worth and its 12-month trend, this month’s money in and out, and the latest activity.' },
  { title: 'Review', text: 'New transactions one at a time: tap a category, and “Always use this” files that merchant from then on.' },
  { title: 'Cash flow', text: 'Job income, business and rental properties, card benefits and spending by month or year, fixed costs and your savings rate.' },
  { title: 'Investments', text: 'Every holding with live prices, gains and the mix by type and brokerage, compared with the S&P 500 or other benchmarks.' },
  { title: 'Mortgages and homes', text: 'Mortgages entered by hand that pay down on schedule, with home values and equity.' },
  { title: 'Upcoming', text: 'Bills and paychecks expected in the next week or month, worked out from your history.' },
  { title: 'Forecast', text: 'Where your net worth is heading year by year, with retirement and life events.' },
  { title: 'Notifications', text: 'Large charges, new transactions, banks that need you, and Sunday’s week ahead.' },
  { title: 'Settings → Features', text: 'Turn on extras such as the News feed, Receipts, statement import and card fees vs. benefits.' },
];

export default async function GettingStartedPage() {
  if (!isSelfHosted()) notFound();
  const user = await requireUser();
  const list = await gettingStarted(await getDb(), user.id);
  const plaidEnv = !process.env.PLAID_CLIENT_ID ? 'none' : process.env.PLAID_ENV === 'production' ? 'production' : 'sandbox';
  const done = list.steps.filter((s) => s.status === 'done' && !s.optional).length;
  const required = list.steps.filter((s) => !s.optional).length;
  return (
    <>
      <PageHeader
        title="Getting started"
        subtitle={
          list.complete
            ? `${appName()} is set up. The optional steps are still here whenever you want them.`
            : `${done} of ${required} done · ${aboutMinutes(list.minutesLeft)} left${list.optionalMinutesLeft ? `, plus ${list.optionalMinutesLeft} min of optional steps` : ''}`
        }
      />
      <div className="mb-4 h-2 overflow-hidden rounded-full bg-surface-2" role="progressbar" aria-valuemin={0} aria-valuemax={required} aria-valuenow={done} aria-label="Setup progress">
        <div className="h-full rounded-full bg-accent transition-all" style={{ width: `${Math.round((done / required) * 100)}%` }} />
      </div>
      <p className="mb-4 text-sm text-muted">
        Your progress is saved as you go: leave any time and come back from any device. Links to other sites open in a new tab.
      </p>
      <GettingStartedList
        list={list}
        plaidRedirectUri={plaidRedirectUri()}
        googleRedirectUri={googleRedirectUri()}
        appAddress={appAddress()}
        plaidEnv={plaidEnv}
      />
      <section className="card mt-6 p-4 sm:p-5">
        <h2 className="text-base font-semibold">What {appName()} can do</h2>
        <ul className="mt-3 grid gap-3 sm:grid-cols-2">
          {TOUR.map((t) => (
            <li key={t.title} className="text-sm">
              <span className="font-medium">{t.title}</span>
              <span className="text-muted"> · {t.text}</span>
            </li>
          ))}
        </ul>
      </section>
    </>
  );
}
