import { AlertTriangle, CheckCircle2, ChevronRight, FileUp, Scale } from 'lucide-react';
import Link from 'next/link';
import { after } from 'next/server';
import { AccountControls, ConnectionMenu } from '@/components/AccountControls';
import { rowAction } from '@/components/row-action';
import { ConnectButton } from '@/components/ConnectButton';
import { SyncButton } from '@/components/SyncButton';
import { buttonClass, Card, Empty, Money, PageHeader, Pill } from '@/components/ui';
import { getDb } from '@/db';
import type { AccountType } from '@/db/schema';
import { BalanceSheet } from '@/components/BalanceSheet';
import { NetWorthChanges } from '@/components/NetWorthChanges';
import { changeDays, changeSince } from '@/lib/net-worth-change';
import { NetWorthChart } from '@/components/Charts';
import { connectionConfirm } from '@/lib/connection-actions';
import { money, shortDate, timeAgo, todayIso } from '@/lib/format';
import { institutionColor } from '@/lib/institutions';
import { accountDisplayName, DEAD_AFTER_DAYS, deadAccounts, duplicateGroups, HIDDEN_EFFECT } from '@/lib/account-names';
import { connectionAnchor } from '@/lib/attention';
import { AttentionBanner } from '@/components/AttentionBanner';
import { DuplicateFlag } from '@/components/DuplicateFlag';
import { HighlightOnHash } from '@/components/HighlightOnHash';
import { notDuplicateIds } from '@/server/duplicates';
import { DeadAccounts } from '@/components/DeadAccounts';
import { lastTransactionDates } from '@/server/account-activity';
import { requireUser } from '@/server/auth';
import { myFeatures } from '@/server/features';
import { listAccounts, listConnections, netWorthByMonth, netWorthChange } from '@/server/data';
import { refreshHomeValues } from '@/server/homes';
import { listMortgages } from '@/server/loans';
import { plaidConfigured } from '@/server/plaid';
import { rentcastConfigured } from '@/server/rentcast';
import { statementAccounts } from '@/server/statement-import';

export const metadata = { title: 'Accounts' };

const GROUPS: { title: string; types: AccountType[]; side: 'assets' | 'liabilities'; color: string }[] = [
  { title: 'Cash', types: ['checking', 'savings'], side: 'assets', color: '#10b981' },
  { title: 'Investments', types: ['investment'], side: 'assets', color: '#6366f1' },
  { title: 'Retirement', types: ['retirement'], side: 'assets', color: '#8b5cf6' },
  { title: 'Other', types: ['other'], side: 'assets', color: '#94a3b8' },
  { title: 'Credit cards', types: ['credit_card'], side: 'liabilities', color: '#f43f5e' },
  { title: 'Loans', types: ['loan'], side: 'liabilities', color: '#f97316' },
];

export default async function AccountsPage({ searchParams }: { searchParams: Promise<{ change?: string }> }) {
  await requireUser();
  const days = changeDays((await searchParams).change);
  const db = await getDb();
  const today = todayIso();
  const [accounts, connections, mortgages, history, importable, features, lastActivity, notDuplicates] = await Promise.all([
    listAccounts(db),
    listConnections(db),
    listMortgages(db, today),
    netWorthByMonth(db, 12),
    statementAccounts(db).then((list) => new Set(list.map((a) => a.id))),
    myFeatures(),
    lastTransactionDates(db),
    notDuplicateIds(db),
  ]);
  const change = await netWorthChange(db, accounts, changeSince(today, days), today);
  const statements = features.has('statements');
  const manual = new Set(mortgages.flatMap((m) => (m.home ? [m.accountId, m.home.accountId] : [m.accountId])));
  const visible = accounts.filter((a) => !a.hidden);
  const listed = accounts.filter((a) => GROUPS.some((g) => g.types.includes(a.type)) && !manual.has(a.id));
  // Same bank, last 4 and type twice: usually one bank connected twice (QA finding 14). Only shown
  // accounts count, so hiding the copy resolves it; "Not a duplicate" is remembered (QA 2026-12-18 B8).
  const duplicateOf = new Map<number, string[]>();
  for (const group of duplicateGroups(listed.filter((a) => !a.hidden), notDuplicates)) {
    for (const id of group) {
      // With its balance, since the copies' names read the same.
      const others = group.filter((other) => other !== id).map((other) => listed.find((a) => a.id === other)!);
      duplicateOf.set(id, others.map((a) => `${accountDisplayName(a)} (${money(a.balanceCents)})`));
    }
  }
  // $0 and quiet for 90 days: offered for hiding in their own collapsed card instead of the lists.
  const dead = deadAccounts(listed, lastActivity, today);
  const deadIds = new Set(dead.map((a) => a.id));
  const netWorth = visible.reduce((s, a) => s + a.balanceCents, 0);
  const configured = plaidConfigured();
  const rentcastOn = rentcastConfigured();
  // Homes still waiting for values (an address saved before RentCast was set up, or a monthly one due)
  // are fetched after this page is sent; the next visit shows them. Same schedule and 48-request limit.
  if (rentcastOn && mortgages.some((m) => m.home?.address)) {
    after(() => refreshHomeValues(db).catch((error) => console.error('Home values failed', error)));
  }

  const groupCards = (side: 'assets' | 'liabilities') => (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          {GROUPS.filter((g) => g.side === side).map((group) => {
            const list = accounts.filter((a) => group.types.includes(a.type) && !manual.has(a.id) && !deadIds.has(a.id));
            if (list.length === 0) return null;
            const hiddenCount = list.filter((a) => a.hidden).length;
            const sum = list.filter((a) => !a.hidden).reduce((s, a) => s + a.balanceCents, 0);
            return (
              <Card key={group.title} title={<span className="flex items-center gap-2"><span className="size-2.5 rounded-full" style={{ background: group.color }} aria-hidden />{group.title}</span>} action={<Money cents={sum} className="font-semibold" />}>
                <ul className="divide-y divide-line">
                  {list.map((a) => (
                    // Phones: name and details on the left; the balance and, under it, the labeled
                    // Nickname / Hide buttons on the right, so no row is spent on the buttons alone.
                    <li
                      key={a.id}
                      id={`account-${a.id}`}
                      className={`grid scroll-mt-20 grid-cols-[minmax(0,1fr)_auto] items-start gap-x-2 rounded-lg py-2 transition sm:grid-cols-[minmax(0,1fr)_auto_auto] sm:items-center sm:gap-x-3 ${a.hidden ? 'opacity-50' : ''}`}
                    >
                      <Link href={a.type === 'investment' || a.type === 'retirement' ? `/investments?account=${a.id}` : `/transactions?account=${a.id}`} className="row-span-2 min-w-0 self-start sm:row-span-1 sm:self-center">
                        {/* The name gets its own truncating span: text straight inside a flex row can't shrink, so it was cut mid-letter on phones. */}
                        <span className="flex min-w-0 items-center gap-2 font-medium" title={a.name}>
                          {(a.type === 'investment' || a.type === 'retirement') && (
                            <span className="size-2.5 shrink-0 rounded-full" style={{ background: institutionColor(a.institutionName) }} aria-hidden />
                          )}
                          <span className="min-w-0 truncate">{a.name}</span>
                        </span>
                        <span className="block truncate text-xs text-muted">
                          {a.institutionName ?? 'Manual'}
                          {a.mask ? ` ••${a.mask}` : ''}
                          {a.nickname ? ` · ${a.originalName}` : ''}
                          {a.type === 'credit_card' && a.limitCents ? ` · ${money(a.limitCents + a.balanceCents)} available` : ''}
                          {a.hidden ? ' · Hidden, not in totals' : ''}
                        </span>
                      </Link>
                      <Money cents={a.balanceCents} className={`justify-self-end font-semibold ${a.balanceCents < 0 ? 'text-neg' : ''}`} />
                      <span className="-mb-2 -mr-2 -mt-1.5 flex justify-end sm:m-0">
                      {statements && importable.has(a.id) && (
                        <Link href={`/accounts/statements?account=${a.id}`} aria-label={`Import a statement for ${a.name}`} title="Import a statement" className={rowAction}>
                          <FileUp className="size-4" aria-hidden />
                          Import
                        </Link>
                      )}
                      <AccountControls id={a.id} name={a.name} nickname={a.nickname} originalName={a.originalName} hidden={a.hidden} />
                      </span>
                      {duplicateOf.has(a.id) && <DuplicateFlag id={a.id} label={accountDisplayName(a)} others={duplicateOf.get(a.id)!} />}
                    </li>
                  ))}
                </ul>
                {hiddenCount > 0 && (
                  <p className="border-t border-line pt-2 text-xs text-muted">
                    {hiddenCount} hidden: not in the {money(sum)} above. {HIDDEN_EFFECT}
                  </p>
                )}
                {group.title === 'Credit cards' && features.has('cardReview') && (
                  <Link href="/accounts/cards" className="mt-1 flex min-h-11 items-center justify-between gap-2 border-t border-line pt-3 text-sm font-medium text-accent">
                    <span className="flex items-center gap-2"><Scale className="size-4" aria-hidden /> Are the fees worth it? Fees vs. benefits</span>
                    <ChevronRight className="size-4" aria-hidden />
                  </Link>
                )}
              </Card>
            );
          })}
        </div>
  );

  return (
    <>
      <PageHeader
        title="Accounts"
        subtitle={
          <>
            Net worth <Money cents={netWorth} className="font-semibold text-ink" />
            {accounts.some((a) => a.hidden) && <span title={HIDDEN_EFFECT}> · hidden accounts not counted</span>}
          </>
        }
        actions={<SyncButton />}
      />
      <HighlightOnHash />
      <AttentionBanner connections={connections} />

      <Card title="Net worth" className="mb-4 overflow-hidden" action={<Money cents={netWorth} hero className="text-lg font-bold" />}>
        <NetWorthChart points={history} />
        <div className="mt-4 border-t border-line pt-4">
          <BalanceSheet accounts={accounts} />
        </div>
      </Card>

      <NetWorthChanges change={change} accounts={accounts} days={days} today={today} />

      <Card title="Add an account" className="mb-4">
        {configured ? (
          <p className="mb-3 text-sm text-muted">You sign in on your bank's own page through Plaid. Tally never sees your password.</p>
        ) : (
          <p className="mb-3 text-sm text-warn">Plaid is not set up yet. Add PLAID_CLIENT_ID and PLAID_SECRET (see the README), then come back here.</p>
        )}
        <div className="flex flex-col gap-2 sm:flex-row">
          {configured && <ConnectButton kind="banking" />}
          {configured && <ConnectButton kind="investments" variant="secondary" />}
          {statements && (
            <Link href="/accounts/statements" className={buttonClass.secondary} title="For cards Plaid can't connect, such as American Express or the Amazon Store Card">
              <FileUp className="size-4" aria-hidden />
              Import Statement
            </Link>
          )}
        </div>
        {/* Statement import is a feature (off until chosen): say where it is, on every screen size
            (QA 2026-12-18: no Import button found on the phone's Accounts). */}
        {!statements && (
          <p className="mt-3 text-xs text-muted" data-testid="statements-off-hint">
            A card Plaid can’t connect, such as American Express or the Amazon Store Card? Turn on Statement import in{' '}
            <Link href="/settings#features" className="-my-3 inline-block py-3 font-medium text-accent underline-offset-2 hover:underline">
              Settings → Features
            </Link>{' '}
            to add it from its statements.
          </p>
        )}
      </Card>

      <h2 className="mb-2 mt-6 flex items-center gap-2 text-sm font-semibold uppercase tracking-wide text-emerald-600 dark:text-emerald-400">Assets</h2>
      {groupCards('assets')}
      <h2 className="mb-2 mt-6 flex items-center gap-2 text-sm font-semibold uppercase tracking-wide text-rose-600 dark:text-rose-400">Liabilities</h2>
      {groupCards('liabilities')}
      <DeadAccounts
        days={DEAD_AFTER_DAYS}
        accounts={dead.map((a) => ({
          id: a.id,
          label: accountDisplayName(a),
          detail: lastActivity.get(a.id) ? `Last transaction ${shortDate(lastActivity.get(a.id)!)}, ${lastActivity.get(a.id)!.slice(0, 4)}` : 'No transactions',
        }))}
      />
      <Card
        title={<a href="/mortgages" className="hover:underline">Mortgages</a>}
        className="mt-4"
        action={
          <a href="/mortgages" className="text-sm font-medium text-accent">
            Open
          </a>
        }
      >
        {mortgages.length === 0 ? (
          <p className="text-sm text-muted">
            Add your mortgages by hand on the <a href="/mortgages" className="font-medium text-accent">Mortgages</a> page: no bank login, just the
            balance, rate and payment.
          </p>
        ) : (
          <ul className="divide-y divide-line">
            {mortgages.map((m) => (
              <li key={m.accountId}>
                <a href="/mortgages" className={`-mx-2 flex items-center justify-between gap-3 rounded-lg px-2 py-3 hover:bg-surface-2 ${m.hidden ? 'opacity-50' : ''}`}>
                  <span className="min-w-0">
                    <span className="block truncate font-medium">{m.name}</span>
                    <span className="block truncate text-xs text-muted">
                      {m.propertyName ? `Business investment · ${m.propertyName}` : 'Our home'}
                      {m.home ? ` · equity ${money(m.home.equityCents)}` : ''}
                    </span>
                  </span>
                  <Money cents={-m.balanceCents} className="font-semibold text-neg" />
                </a>
              </li>
            ))}
          </ul>
        )}
      </Card>

      <Card title="Connections" className="mt-4">
        {connections.length === 0 ? (
          <Empty>Nothing connected yet.</Empty>
        ) : (
          <ul className="divide-y divide-line">
            {connections.map((c) => (
              // Its id is where "needs attention" links land (QA 2026-12-18 B6). Status sits right above
              // the buttons, and Reconnect says so on phones too instead of being a bare icon.
              <li key={c.id} id={connectionAnchor(c.id)} className="-mx-2 flex scroll-mt-20 flex-col gap-2 rounded-xl px-2 py-3 transition sm:flex-row sm:items-center sm:gap-3">
                <span className="flex min-w-0 flex-1 items-center gap-3">
                  {c.status === 'ok' ? <CheckCircle2 className="size-5 shrink-0 text-pos" aria-hidden /> : <AlertTriangle className="size-5 shrink-0 text-warn" aria-hidden />}
                  <span className="min-w-0 flex-1">
                    <span className="flex min-w-0 items-center gap-2">
                      <span className="truncate font-medium" title={c.institutionName}>{c.institutionName}</span>
                      <span className="shrink-0"><Pill>{c.kind === 'investments' ? 'Investments' : 'Banking'}</Pill></span>
                    </span>
                    {/* Which accounts this connection brings in, so two connections to one bank can be told apart. */}
                    {accounts.some((a) => a.plaidItemId === c.id) && (
                      <span className="block truncate text-xs text-muted" data-testid="connection-accounts">
                        {accounts
                          .filter((a) => a.plaidItemId === c.id)
                          .map((a) => `${a.name}${a.mask ? ` ••${a.mask}` : ''}`)
                          .join(', ')}
                      </span>
                    )}
                    <span className={`block text-xs ${c.status === 'ok' ? 'text-muted' : 'font-medium text-warn'}`}>
                      {c.status === 'ok' ? `Updated ${timeAgo(c.lastSyncedAt)}` : (c.error ?? 'Needs attention')}
                    </span>
                  </span>
                </span>
                {configured && (
                  <span className={`flex flex-wrap items-start gap-2 sm:max-w-sm sm:justify-end sm:pl-0 ${c.status === 'ok' ? 'justify-end' : 'pl-8'}`}>
                    {c.status !== 'ok' && (
                      <ConnectButton kind={c.kind} itemId={c.id} variant="primary" icon="signIn" showLabel name={c.institutionName} confirm={connectionConfirm('reconnect', c.institutionName)} />
                    )}
                    {c.status === 'ok' && (
                      <ConnectButton kind={c.kind} itemId={c.id} variant="secondary" icon="refresh" name={c.institutionName} label="Update sharing" confirm={connectionConfirm('update', c.institutionName)} />
                    )}
                    <ConnectionMenu id={c.id} name={c.institutionName} />
                  </span>
                )}
              </li>
            ))}
          </ul>
        )}
      </Card>
    </>
  );
}
