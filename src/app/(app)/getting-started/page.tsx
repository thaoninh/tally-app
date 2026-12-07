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

/** What the app does, for a household that just installed it (bug #34). Shown first, so they see what they're setting up. */
const TOUR: { emoji: string; title: string; text: string }[] = [
  { emoji: '🏠', title: 'Home', text: 'Net worth and its 12-month trend, this month’s money in and out, and the latest activity.' },
  { emoji: '👆', title: 'Review', text: 'New transactions one at a time: tap a category, and “Always use this” files that merchant from then on.' },
  { emoji: '💸', title: 'Cash flow', text: 'Job income, business and rental properties, card benefits and spending by month or year, fixed costs and your savings rate.' },
  { emoji: '📈', title: 'Investments', text: 'Every holding with live prices, gains and the mix by type and brokerage, compared with the S&P 500 or other benchmarks.' },
  { emoji: '🏡', title: 'Mortgages and homes', text: 'Mortgages entered by hand that pay down on schedule, with home values and equity.' },
  { emoji: '📅', title: 'Upcoming', text: 'Bills and paychecks expected in the next week or month, worked out from your history.' },
  { emoji: '🔭', title: 'Forecast', text: 'Where your net worth is heading year by year, with retirement and life events.' },
  { emoji: '🔔', title: 'Notifications', text: 'Large charges, new transactions, banks that need you, and Sunday’s week ahead.' },
  { emoji: '✨', title: 'Settings → Features', text: 'Turn on extras such as the News feed, Receipts, statement import and card fees vs. benefits.' },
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
      <PageHeader title="Getting started" />
      <section
        aria-labelledby="tour-title"
        className="relative mb-6 overflow-hidden rounded-2xl hero-card p-4 text-white shadow-lg shadow-black/10 sm:p-6"
      >
        <span className="pointer-events-none absolute -right-16 -top-16 size-48 rounded-full bg-white/10" aria-hidden />
        <span className="pointer-events-none absolute -bottom-20 -left-10 size-44 rounded-full hero-glow" aria-hidden />
        <p className="relative text-sm font-medium text-white/80">Welcome! Here’s what’s waiting for you</p>
        <h2 id="tour-title" className="relative mt-1 text-2xl font-bold tracking-tight sm:text-3xl">
          What {appName()} can do
        </h2>
        {/* Phones get compact tiles (name only) so the checklist isn't two screens down; wider screens add what each does. */}
        <ul className="relative mt-4 grid grid-cols-2 gap-2 lg:grid-cols-3">
          {TOUR.map((t) => (
            <li key={t.title} className="flex items-center gap-2 rounded-xl bg-white/15 p-2.5 text-sm backdrop-blur-sm sm:items-start sm:gap-3 sm:p-3">
              <span className="text-lg leading-none sm:text-xl" aria-hidden>
                {t.emoji}
              </span>
              <span className="min-w-0">
                <span className="block font-semibold leading-snug">{t.title}</span>
                <span className="hidden text-white/85 sm:block">{t.text}</span>
              </span>
            </li>
          ))}
        </ul>
      </section>
      <p className="text-sm font-medium">
        {list.complete
          ? `${appName()} is set up. The optional steps are still here whenever you want them.`
          : `${done} of ${required} done · ${aboutMinutes(list.minutesLeft)} left${list.optionalMinutesLeft ? `, plus ${list.optionalMinutesLeft} min of optional steps` : ''}`}
      </p>
      <div className="mb-4 mt-2 h-2 overflow-hidden rounded-full bg-surface-2" role="progressbar" aria-valuemin={0} aria-valuemax={required} aria-valuenow={done} aria-label="Setup progress">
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
    </>
  );
}
