import { AlertTriangle, ArrowRight, Newspaper, Sparkles } from 'lucide-react';
import { appName } from '@/lib/app-name';
import { isSelfHosted } from '@/server/setup-key';
import Link from 'next/link';
import { after } from 'next/server';
import { Suspense } from 'react';
import { NetWorthChart } from '@/components/Charts';
import { InvestmentWatch, InvestmentWatchSkeleton } from '@/components/InvestmentWatch';
import { ConnectButton } from '@/components/ConnectButton';
import { SyncButton } from '@/components/SyncButton';
import { TransactionList } from '@/components/TransactionList';
import { Card, Empty, Money, PageHeader } from '@/components/ui';
import { getDb } from '@/db';
import { AREA_COLORS, money, timeAgo, todayIso } from '@/lib/format';
import { monthPeriod } from '@/lib/periods';
import { summarize } from '@/lib/summary';
import { netWorthOf } from '@/lib/net-worth';
import { requireUser } from '@/server/auth';
import {
  flows,
  listAccounts,
  listCategories,
  listConnections,
  listTransactions,
  netWorthByMonth,
  reviewCount,
} from '@/server/data';
import { plaidConfigured } from '@/server/plaid';
import { getPlaid } from '@/server/plaid-instance';
import { syncAllAndNotify } from '@/server/notify';
import { investmentWatch } from '@/server/quotes';
import { myFeatures } from '@/server/features';
import { AgentChat } from '@/components/agent/AgentChat';
import type { Db } from '@/db';
import { chatMessages, latestChatId } from '@/server/agent';
import { unreadNotifications } from '@/server/inbox';
import type { ConnectionRow } from '@/server/data';

const STALE_MS = 6 * 60 * 60 * 1000;

/** Refresh in the background when the data is more than six hours old (Home and the agent's chat). */
function refreshIfStale(db: Db, connections: ConnectionRow[]) {
  const stale = connections.some((c) => c.status === 'ok' && (!c.lastSyncedAt || Date.now() - new Date(c.lastSyncedAt).getTime() > STALE_MS));
  if (stale && plaidConfigured()) after(async () => void (await syncAllAndNotify(db, getPlaid())));
}

const SUGGESTIONS = ['How are my investments doing?', 'Where did my money go last month?', 'What bills are coming up?', 'How is this week going?', 'What’s my net worth?'];

async function AgentHome({ db, userId, name, fresh }: { db: Db; userId: string; name: string | null | undefined; fresh: boolean }) {
  // `fresh` (/?chat=new, bug #33): open a new, empty chat instead of the latest one.
  const [connections, chatId, features, unread] = await Promise.all([
    listConnections(db),
    fresh ? null : latestChatId(db, userId),
    myFeatures(),
    unreadNotifications(db, userId),
  ]);
  refreshIfStale(db, connections);
  const messages = chatId ? await chatMessages(db, userId, chatId) : [];
  const broken = connections.filter((c) => c.status !== 'ok');
  const suggestions = broken.length ? ['Which bank connections need attention?', ...SUGGESTIONS] : SUGGESTIONS;
  return (
    <AgentChat chatId={chatId} messages={messages} first={name?.split(' ')[0] ?? null} suggestions={suggestions} features={[...features]} unread={unread} />
  );
}

export default async function HomePage({ searchParams }: { searchParams: Promise<{ chat?: string }> }) {
  const user = await requireUser();
  const db = await getDb();
  // Tally agent (bug #35): Home is the chat.
  if ((await myFeatures()).has('agent')) {
    const { chat } = await searchParams;
    return <AgentHome db={db} userId={user.id} name={user.name} fresh={chat === 'new'} />;
  }
  const month = monthPeriod(todayIso().slice(0, 7));
  const [accounts, connections, categories, recent, toReview, rows, history, features] = await Promise.all([
    listAccounts(db),
    listConnections(db),
    listCategories(db),
    listTransactions(db, { limit: 6 }),
    reviewCount(db),
    flows(db, month.from, month.to),
    netWorthByMonth(db, 12),
    myFeatures(),
  ]);

  refreshIfStale(db, connections);

  const { netWorthCents: netWorth, assetsCents: assets, debtsCents: debts } = netWorthOf(accounts);
  const s = summarize(rows);
  const broken = connections.filter((c) => c.status !== 'ok');
  const lastSync = connections.reduce<Date | null>((latest, c) => (c.lastSyncedAt && (!latest || c.lastSyncedAt > latest) ? c.lastSyncedAt : latest), null);
  const first = user.name?.split(' ')[0];

  if (accounts.length === 0) {
    return (
      <>
        <PageHeader title={first ? `Hi, ${first}` : 'Welcome'} subtitle="Let's connect your accounts." />
        <Card>
          <div className="mx-auto max-w-md py-6 text-center">
            <Sparkles className="mx-auto mb-3 size-8 text-accent" aria-hidden />
            <h2 className="text-lg font-semibold">Connect your first account</h2>
            <p className="mb-5 mt-1 text-sm text-muted">
              Sign in to your bank or brokerage on its own page through Plaid. {appName()} never sees your bank password.
            </p>
            {plaidConfigured() ? (
              <div className="flex flex-col items-center gap-2 sm:flex-row sm:justify-center">
                <ConnectButton kind="banking" />
                <ConnectButton kind="investments" variant="secondary" />
              </div>
            ) : (
              isSelfHosted() ? (
                <Link href="/getting-started#plaid-keys" className="text-sm font-medium text-warn underline">
                  Paste your Plaid keys on Getting started first.
                </Link>
              ) : (
                <p className="text-sm text-warn">Plaid keys are not set up yet. See the README.</p>
              )
            )}
          </div>
        </Card>
      </>
    );
  }

  const tiles = [
    { label: 'Job income', cents: s.job, color: AREA_COLORS.job, href: `/cash-flow/detail?t=job&m=${month.key}` },
    { label: 'Business investment, net', cents: s.rentalNet, color: AREA_COLORS.rental, href: `/cash-flow/detail?t=rental&m=${month.key}` },
    { label: 'Card benefits', cents: s.benefits, color: AREA_COLORS.card_benefit, href: `/cash-flow/detail?t=benefits&m=${month.key}` },
    { label: 'Business costs', cents: s.business, color: AREA_COLORS.business, href: `/cash-flow/detail?t=business&m=${month.key}` },
  ];

  return (
    <>
      <PageHeader
        title={first ? `Hi, ${first}` : 'Home'}
        subtitle={lastSync ? `Updated ${timeAgo(lastSync)}` : 'Not refreshed yet'}
        actions={<SyncButton />}
      />

      {broken.length > 0 && (
        <Link href="/accounts" className="mb-4 flex items-center gap-3 rounded-2xl bg-warn-soft p-4 text-sm text-warn">
          <AlertTriangle className="size-5 shrink-0" aria-hidden />
          <span className="flex-1">{broken.map((c) => c.institutionName).join(', ')} need{broken.length === 1 ? 's' : ''} attention.</span>
          <ArrowRight className="size-4" aria-hidden />
        </Link>
      )}

      {toReview > 0 && (
        <Link href="/review" className="mb-4 flex items-center gap-3 rounded-2xl bg-gradient-to-r from-amber-500 to-orange-500 p-4 text-white shadow-sm transition hover:opacity-95">
          <span className="grid size-10 place-items-center rounded-full bg-white/20 text-lg font-bold">{toReview}</span>
          <span className="flex-1">
            <span className="block font-semibold">Transactions to review</span>
            <span className="block text-sm opacity-90">Give them a category. It takes a few taps.</span>
          </span>
          <ArrowRight className="size-5" aria-hidden />
        </Link>
      )}

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-5">
        <Link
          href="/accounts"
          className="relative overflow-hidden rounded-2xl hero-card p-4 text-white shadow-lg shadow-black/10 transition hover:shadow-xl sm:p-5 lg:col-span-3"
        >
          <span className="pointer-events-none absolute -right-16 -top-16 size-48 rounded-full bg-white/10" aria-hidden />
          <span className="pointer-events-none absolute -bottom-20 right-24 size-40 rounded-full hero-glow" aria-hidden />
          <p className="relative text-sm font-medium text-white/80">Net worth</p>
          <p className="num relative mt-1 text-3xl font-bold tracking-tight sm:text-4xl" data-testid="net-worth">{money(netWorth)}</p>
          <p className="relative mt-1 flex flex-wrap gap-2 text-sm">
            <span className="rounded-full bg-white/15 px-2.5 py-0.5">{money(assets)} assets</span>
            <span className="rounded-full bg-white/15 px-2.5 py-0.5">{money(-debts)} owed</span>
          </p>
          <div className="relative mt-3">
            <NetWorthChart points={history} onColor />
          </div>
        </Link>

        <Card className="lg:col-span-2" title={month.label} action={<Link href="/cash-flow" className="text-sm font-medium text-accent">Details</Link>}>
          <dl className="grid grid-cols-2 gap-3">
            <div className="rounded-xl bg-gradient-to-br from-emerald-500/15 to-emerald-500/5 p-3">
              <dt className="text-xs font-medium text-emerald-700 dark:text-emerald-300">Money in</dt>
              <dd className="num text-lg font-semibold">{money(s.income)}</dd>
            </div>
            <div className="rounded-xl bg-gradient-to-br from-rose-500/15 to-rose-500/5 p-3">
              <dt className="text-xs font-medium text-rose-700 dark:text-rose-300">Money out</dt>
              <dd className="num text-lg font-semibold">{money(s.spending)}</dd>
            </div>
          </dl>
          <ul className="mt-3 space-y-2">
            {tiles.map((t) => (
              <li key={t.label}>
                <Link href={t.href} className="-mx-2 flex items-center justify-between gap-2 rounded-lg px-2 py-1 text-sm hover:bg-surface-2">
                  <span className="flex items-center gap-2">
                    <span className="size-2.5 rounded-full" style={{ background: t.color }} aria-hidden />
                    {t.label}
                  </span>
                  <Money cents={t.cents} className="font-medium" />
                </Link>
              </li>
            ))}
            <li className="flex items-center justify-between gap-2 border-t border-line pt-2 text-sm font-semibold">
              <span>Left over</span>
              <Money cents={s.net} className={s.net < 0 ? 'text-neg' : 'text-pos'} />
            </li>
          </ul>
        </Card>
      </div>

      {features.has('investmentWatch') && (
        <Suspense fallback={<InvestmentWatchSkeleton />}>
          <InvestmentWatchPanel userId={user.id} />
        </Suspense>
      )}

      {features.has('news') && (
        <Link href="/news" className="mt-4 flex min-h-11 items-center gap-3 rounded-2xl bg-sky-500/10 p-4 text-sm transition hover:bg-sky-500/15">
          <Newspaper className="size-5 shrink-0 text-sky-600" aria-hidden />
          <span className="flex-1">
            <span className="block font-semibold">News feed</span>
            <span className="block text-muted">Your day and week in money, what to watch, and headlines on what you hold.</span>
          </span>
          <ArrowRight className="size-4 text-muted" aria-hidden />
        </Link>
      )}

      <Card className="mt-4" title="Latest activity" action={<Link href="/transactions" className="text-sm font-medium text-accent">See all</Link>}>
        {recent.length === 0 ? <Empty>No transactions yet. They appear after the first refresh.</Empty> : <TransactionList rows={recent} categories={categories} showDates={false} />}
      </Card>
    </>
  );
}

/** Streams in after the rest of Home, so a slow price source never holds the page up. */
async function InvestmentWatchPanel({ userId }: { userId: string }) {
  try {
    return <InvestmentWatch data={await investmentWatch(await getDb(), userId)} />;
  } catch (error) {
    console.error('Investment watch failed', error);
    return <InvestmentWatchSkeleton message="Prices couldn’t load right now. Try again in a minute." />;
  }
}
