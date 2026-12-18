import Link from 'next/link';
import { Donut } from '@/components/Charts';
import { AccountSwitcher } from '@/components/AccountSwitcher';
import { ConnectButton } from '@/components/ConnectButton';
import { CostBasisForm } from '@/components/CostBasisForm';
import { SyncButton } from '@/components/SyncButton';
import { Card, Empty, Money, PageHeader } from '@/components/ui';
import { getDb } from '@/db';
import { amountTone, heroMoney, money, percent, timeAgo, todayIso } from '@/lib/format';
import { RANGES, type Range } from '@/lib/performance';
import { BENCHMARKS } from '@/server/prices';
import { accountKind, Performance } from './Performance';
import { HoldingsByAccount, HoldingsByTicker, HoldingsInAccount, HoldingsViewSwitch, type HoldingsView } from './HoldingsList';
import { HoldingsSort, HoldingsSortProvider } from './HoldingsSort';
import { getHoldingsSort } from '@/server/mutations';
import { institutionColor } from '@/lib/institutions';
import { requireUser } from '@/server/auth';
import { myFeatures } from '@/server/features';
import { listAccounts, listConnections, type HoldingRow } from '@/server/data';
import { listLiveHoldings } from '@/server/quotes';
import { latestQuoteTime, priceSourceNote } from '@/lib/live-prices';
import { listManualHoldings } from '@/server/manual-holdings';
import { gainBasisText, gainPercent, investmentTotals } from '@/lib/investment-totals';
import { ManualHoldings } from '@/components/ManualHoldings';
import { plaidConfigured } from '@/server/plaid';

export const metadata = { title: 'Investments' };

const TYPE_LABELS: Record<string, string> = {
  equity: 'Stocks',
  etf: 'ETFs',
  'mutual fund': 'Mutual funds',
  'fixed income': 'Bonds',
  cash: 'Cash',
  derivative: 'Options',
  cryptocurrency: 'Crypto',
};
const COLORS = ['#0f766e', '#2563eb', '#9333ea', '#d97706', '#dc2626', '#0891b2', '#64748b'];
const typeOf = (h: Pick<HoldingRow, 'isCash' | 'type'>) => (h.isCash ? 'Cash' : (TYPE_LABELS[h.type ?? ''] ?? 'Other'));

export default async function InvestmentsPage({
  searchParams,
}: {
  searchParams: Promise<{ account?: string; range?: string; bench?: string; view?: string }>;
}) {
  const user = await requireUser();
  const { account, range: rangeParam, bench: benchParam, view: viewParam } = await searchParams;
  const view: HoldingsView = viewParam === 'ticker' ? 'ticker' : 'account';
  // Links in the holdings list keep the chosen period and benchmark.
  const keep = Object.fromEntries(Object.entries({ range: rangeParam, bench: benchParam }).filter(([, v]) => v)) as Record<string, string>;
  const range: Range = (RANGES as readonly string[]).includes(rangeParam ?? '') ? (rangeParam as Range) : '1Y';
  const bench = BENCHMARKS.find((b) => b.symbol === benchParam) ?? BENCHMARKS[0];
  const db = await getDb();
  const [allHoldings, accounts, connections, allManual, sort, features] = await Promise.all([
    listLiveHoldings(db),
    listAccounts(db),
    listConnections(db),
    listManualHoldings(db),
    getHoldingsSort(db, user.id),
    myFeatures(),
  ]);
  const investAccounts = accounts.filter((a) => !a.hidden && (a.type === 'investment' || a.type === 'retirement'));
  // Holdings from the brokerage. Gain, cost and performance use only these.
  const holdings = account ? allHoldings.filter((h) => h.accountId === Number(account)) : allHoldings;
  // Holdings you entered count only for accounts the brokerage sends none for.
  const reported = new Set(allHoldings.map((h) => h.accountId));
  const manual = allManual.filter((h) => !reported.has(h.accountId) && (!account || h.accountId === Number(account)));
  const shown = [...holdings, ...manual].sort((a, b) => b.valueCents - a.valueCents);
  const selected = account ? (investAccounts.find((a) => a.id === Number(account)) ?? null) : null;
  const inView = selected ? [selected] : investAccounts;

  if (investAccounts.length === 0) {
    return (
      <>
        <PageHeader title="Investments" />
        <Card>
          <div className="mx-auto max-w-md py-6 text-center">
            <p className="font-semibold">No investment accounts yet</p>
            <p className="mb-4 mt-1 text-sm text-muted">Connect Fidelity, Schwab, Vanguard, a 401(k) or an IRA to see your holdings here.</p>
            {plaidConfigured() ? <ConnectButton kind="investments" /> : <p className="text-sm text-warn">Plaid keys are not set up yet.</p>}
          </div>
        </Card>
      </>
    );
  }

  const value = account
    ? (investAccounts.find((a) => a.id === Number(account))?.balanceCents ?? 0)
    : investAccounts.reduce((s, a) => s + a.balanceCents, 0);
  // Same function as the Tally agent's answer, so both say the same gain.
  const totals = investmentTotals(inView, holdings);
  const gain = totals.gainCents;
  // One line for the gain everywhere on the page: what it's a percentage of, and what it leaves out.
  const gainText = totals.hasCost ? `${gain > 0 ? '+' : ''}${money(gain)}` : '—';
  const gainBasis = gainBasisText(totals, money);
  // The cost you type in is for an account whose brokerage sends no cost for anything it holds.
  const brokerageCost = holdings.some((h) => !h.isCash && h.costBasisCents !== null);
  const held = shown.reduce((s, h) => s + h.valueCents, 0);
  const byType = [...shown.reduce((m, h) => m.set(typeOf(h), (m.get(typeOf(h)) ?? 0) + h.valueCents), new Map<string, number>())]
    .sort((a, b) => b[1] - a[1])
    .map(([name, cents], i) => ({ name, cents, color: COLORS[i % COLORS.length]! }));
  // Where it's held comes from account balances, so accounts whose brokerage doesn't list holdings still count.
  const byInstitution = [
    ...inView.reduce(
      (m, a) => (a.balanceCents > 0 ? m.set(a.institutionName ?? 'Other', (m.get(a.institutionName ?? 'Other') ?? 0) + a.balanceCents) : m),
      new Map<string, number>(),
    ),
  ]
    .sort((a, b) => b[1] - a[1])
    .map(([name, cents]) => ({ name, cents, color: institutionColor(name) }));
  const inViewTotal = byInstitution.reduce((s, t) => s + t.cents, 0);
  // Money in accounts the brokerage reports only as a balance, without the holdings.
  const notItemized = Math.max(0, value - held);
  const mix = notItemized > 100 ? [...byType, { name: 'Not itemized by brokerage', cents: notItemized, color: '#cbd5e1' }] : byType;
  const mixTotal = mix.reduce((s, t) => s + t.cents, 0);
  const connection = selected?.plaidItemId ? connections.find((c) => c.id === selected.plaidItemId) : undefined;
  const cashHeld = shown.filter((h) => h.isCash).reduce((s, h) => s + h.valueCents, 0);
  const retirement = investAccounts.filter((a) => a.type === 'retirement').reduce((s, a) => s + a.balanceCents, 0);
  const priceNote = priceSourceNote(holdings);
  // Two bases on one page (QA finding 13): holdings are valued at live quotes; account balances (the
  // totals here and in Performance) are what the brokerage last reported. Each says which, and when.
  const quotedAt = latestQuoteTime(holdings);
  const balancesAt = inView.map((a) => a.balanceUpdatedAt).filter((d): d is Date => d !== null).sort((a, b) => +new Date(a) - +new Date(b)).at(-1) ?? null;
  const balanceBasis = `Brokerage balance${inView.length === 1 ? '' : 's'}${balancesAt ? `, updated ${timeAgo(new Date(balancesAt))}` : ''}`;
  const holdingsBasis = quotedAt ? `Live prices, as of ${timeAgo(quotedAt)}` : priceNote;

  return (
    <>
      <PageHeader
        title="Investments"
        subtitle={priceNote ?? undefined}
        actions={<SyncButton />}
      />
      {/* Two up on a phone (value and gain), with what they cover in one line under them; three cards on wider screens. */}
      <div className="mb-4 grid grid-cols-2 gap-2 sm:flex sm:flex-wrap sm:gap-3" data-testid="investment-summary">
        <div className="card min-w-0 p-3 sm:min-w-[16rem] sm:flex-[2_1_20rem] sm:p-4">
          <p className="text-xs text-muted">Total value</p>
          <p className="num whitespace-nowrap text-xl font-bold tracking-tight sm:text-3xl">{heroMoney(value)}</p>
          <p className="hidden text-[11px] text-muted sm:block" data-testid="value-basis">
            {balanceBasis}
            {!account && retirement > 0 && ` · ${money(retirement)} in retirement accounts`}
          </p>
        </div>
        <div className="card min-w-0 p-3 sm:min-w-[11rem] sm:flex-[1_1_11rem] sm:p-4">
          <p className="text-xs text-muted">Gain</p>
          <p className={`num whitespace-nowrap text-xl font-bold ${amountTone(gain)}`}>{gainText}</p>
          {totals.hasCost && <p className={`num text-xs font-medium sm:hidden ${amountTone(gain)}`}>{percent(gainPercent(totals), { signed: true })}</p>}
          <p className="hidden text-[11px] text-muted sm:block" data-testid="gain-basis">{gainBasis}</p>
        </div>
        <div className="card hidden min-w-0 p-3 sm:block sm:min-w-[11rem] sm:flex-[1_1_11rem] sm:p-4">
          <p className="text-xs text-muted">Holdings</p>
          <p className="num text-lg font-bold sm:text-xl">{shown.length}</p>
          <p className="text-[11px] text-muted">in {account ? 1 : investAccounts.length} account{investAccounts.length === 1 || account ? '' : 's'}</p>
        </div>
        <p className="col-span-2 px-1 text-[11px] leading-snug text-muted sm:hidden">
          Gain {gainBasis} · {shown.length} holding{shown.length === 1 ? '' : 's'} in {account ? 1 : investAccounts.length} account
          {investAccounts.length === 1 || account ? '' : 's'} · {balanceBasis}
          {!account && retirement > 0 && ` · ${money(retirement)} in retirement accounts`}
        </p>
      </div>

      <AccountSwitcher
        selectedId={selected?.id ?? null}
        accounts={investAccounts.map((a) => ({
          id: a.id,
          name: a.name,
          kind: accountKind(a),
          mask: a.mask,
          balanceCents: a.balanceCents,
          group: a.institutionName ?? 'Manual',
          color: institutionColor(a.institutionName),
        }))}
      />

      {selected && (
        <section className="card mb-4 overflow-hidden" aria-label="This account">
          <div className="h-1.5" style={{ background: institutionColor(selected.institutionName) }} aria-hidden />
          <div className="p-4 sm:p-5">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0">
                <h2 className="flex flex-wrap items-center gap-2 text-lg font-semibold">
                  {selected.name}
                  <span className="rounded-full bg-surface-2 px-2 py-0.5 text-xs font-semibold text-muted">{accountKind(selected)}</span>
                </h2>
                <p className="text-sm text-muted">
                  <span className="font-medium" style={{ color: institutionColor(selected.institutionName) }}>
                    {selected.institutionName ?? 'Manual'}
                  </span>
                  {selected.mask && <> · Account ••{selected.mask}</>}
                  {selected.nickname && <> · Bank name: {selected.originalName}</>}
                  {selected.officialName && selected.officialName !== selected.name && selected.officialName !== selected.originalName && <> · {selected.officialName}</>}
                </p>
              </div>
              <div className="text-right">
                <p className="num whitespace-nowrap text-2xl font-bold">{money(selected.balanceCents)}</p>
                <p className="text-xs text-muted">
                  {selected.balanceUpdatedAt ? `Balance updated ${timeAgo(new Date(selected.balanceUpdatedAt))}` : 'Not updated yet'}
                </p>
              </div>
            </div>
            <dl className="mt-4 grid grid-cols-[repeat(auto-fit,minmax(9rem,1fr))] gap-2 text-sm">
              <div className="rounded-xl bg-surface-2 p-3">
                <dt className="text-xs text-muted">Holdings</dt>
                <dd className="font-semibold">{shown.length || 'None reported'}</dd>
                {manual.length > 0 && <dd className="text-[11px] text-muted">Entered by you</dd>}
              </div>
              <div className="rounded-xl bg-surface-2 p-3">
                <dt className="text-xs text-muted">Invested</dt>
                <dd className="num font-semibold">{shown.length ? money(held - cashHeld) : '—'}</dd>
              </div>
              <div className="rounded-xl bg-surface-2 p-3">
                <dt className="text-xs text-muted">Cash</dt>
                <dd className="num font-semibold">{shown.length ? money(cashHeld) : '—'}</dd>
              </div>
              <div className="rounded-xl bg-surface-2 p-3">
                <dt className="text-xs text-muted">Gain on cost</dt>
                <dd className={`num font-semibold ${amountTone(gain)}`}>{totals.hasCost ? `${gainText} · ${percent(gainPercent(totals), { signed: true })}` : '—'}</dd>
                {totals.typedCostCount > 0 && <dd className="text-[11px] text-muted">From the amount you entered</dd>}
                {(totals.missingCostCount > 0 || !totals.hasCost) && <dd className="text-[11px] text-muted">{gainBasis}</dd>}
              </div>
              <div className="rounded-xl bg-surface-2 p-3">
                <dt className="text-xs text-muted">Connection</dt>
                <dd className={`font-semibold ${connection && connection.status !== 'ok' ? 'text-warn' : ''}`}>
                  {connection ? (connection.status === 'ok' ? 'Working' : 'Needs attention') : 'Manual'}
                </dd>
                {connection?.lastSyncedAt && <dd className="text-[11px] text-muted">Synced {timeAgo(new Date(connection.lastSyncedAt))}</dd>}
              </div>
            </dl>
            {shown.length === 0 && (
              <p className="mt-3 rounded-xl bg-warn-soft p-3 text-sm text-warn">
                {selected.institutionName ?? 'The brokerage'} sends this account's balance through Plaid, but not what it holds, so
                Tally can't list its stocks. Tally charts its balance instead as daily history builds up.
                {connection && (
                  <>
                    {' '}
                    If you can see the holdings on {selected.institutionName ?? 'the brokerage'}'s own site, it's usually a sharing
                    setting: on{' '}
                    <Link href="/accounts" className="font-semibold underline">
                      Accounts
                    </Link>
                    , tap <b>Update sharing</b> next to {selected.institutionName ?? 'this connection'}, and on its page tick every
                    account and allow positions or holdings. Stock plan accounts (RSUs, ESPP) and some 401(k)s don't share holdings at
                    all.
                  </>
                )}{' '}
                You can also add them yourself below.
              </p>
            )}
            {holdings.length === 0 && (
              <ManualHoldings
                accountId={selected.id}
                balanceCents={selected.balanceCents}
                items={manual.map(({ manualId, name, ticker, type, percent, shares, valueCents }) => ({ manualId, name, ticker, type, percent, shares, valueCents }))}
              />
            )}
            {!brokerageCost && <CostBasisForm
                key={`${selected.id}-${selected.costBasisCents}-${selected.costShares}-${selected.costAvgPrice}`}
                accountId={selected.id}
                costBasisCents={selected.costBasisCents}
                costShares={selected.costShares}
                costAvgPrice={selected.costAvgPrice}
              />}
            <div className="mt-3 flex flex-wrap gap-3 text-sm">
              <a href={`/transactions?account=${selected.id}`} className="font-medium text-accent">Transactions in this account</a>
              <a href="/investments" className="font-medium text-muted hover:text-ink">← All accounts</a>
            </div>
          </div>
        </section>
      )}


      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <Card
          title="Holdings"
          className="lg:col-span-2"
          action={
            !account ? (
              <HoldingsViewSwitch view={view} query={keep} />
            ) : (
            <ul className="flex flex-wrap justify-end gap-x-3 gap-y-1 text-xs text-muted">
              {byInstitution.map((t) => (
                <li key={t.name} className="flex items-center gap-1.5">
                  <span className="size-2.5 rounded-full" style={{ background: t.color }} aria-hidden />
                  {t.name}
                </li>
              ))}
            </ul>
            )
          }
        >
          {shown.length > 0 && holdingsBasis && (
            <p className="mb-2 text-xs text-muted" data-testid="holdings-basis">
              {holdingsBasis}. Holdings are valued at these prices; account totals use the brokerage&apos;s balance, so the two can differ a little.
            </p>
          )}
          {shown.length === 0 ? (
            <Empty>No holdings in this account.</Empty>
          ) : (
            // The buttons and the list share the sort on screen, so a tap re-orders at once.
            <HoldingsSortProvider sort={sort}>
              <HoldingsSort view={account ? 'single' : view} />
              {!account && view === 'ticker' ? (
                <HoldingsByTicker rows={shown} total={held} sort={sort} />
              ) : !account ? (
                <HoldingsByAccount
                  rows={shown}
                  query={keep}
                  total={held}
                  sort={sort}
                  balances={Object.fromEntries(investAccounts.map((a) => [a.id, a.balanceCents]))}
                  masks={Object.fromEntries(investAccounts.map((a) => [a.id, a.mask]))}
                />
              ) : (
                <HoldingsInAccount
                  rows={shown}
                  sort={sort}
                  notes={Object.fromEntries(
                    manual.map((m) => [`${m.accountId}-${m.securityId}`, `${m.percent}% of the account · entered by you`]),
                  )}
                />
              )}
            </HoldingsSortProvider>
          )}
          {/* The watchlist lives in Home's Investment watch (Home is a chat while the agent is on). */}
          {features.has('investmentWatch') && !features.has('agent') && (
            <p className="mt-2 flex flex-wrap items-center gap-x-2 border-t border-line pt-2 text-xs text-muted">
              Following tickers you don&apos;t own?
              <Link href="/#watchlist" className="flex min-h-11 items-center text-sm font-medium text-accent">
                Your watchlist on Home →
              </Link>
            </p>
          )}
        </Card>

        <Card title="Where it's held">
          {byInstitution.length === 0 ? (
            <Empty>No balance reported yet.</Empty>
          ) : (
            <div className="flex flex-col items-center gap-4 sm:flex-row">
              <Donut items={byInstitution} />
              <ul className="w-full space-y-1.5 text-sm">
                {byInstitution.map((t) => (
                  <li key={t.name} className="flex items-center justify-between gap-2">
                    <span className="flex items-center gap-2"><span className="size-2.5 rounded-full" style={{ background: t.color }} />{t.name}</span>
                    <span className="num">{money(t.cents)} <span className="text-muted">{inViewTotal ? Math.round((t.cents / inViewTotal) * 100) : 0}%</span></span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </Card>
        <Card title="Mix">
          {mix.length === 0 ? (
            <Empty>No holdings reported yet.</Empty>
          ) : (
            <div className="flex flex-col items-center gap-4 sm:flex-row">
              <Donut items={mix} />
              <ul className="w-full space-y-1.5 text-sm">
                {mix.map((t) => (
                  <li key={t.name} className="flex items-center justify-between gap-2">
                    <span className="flex items-center gap-2"><span className="size-2.5 rounded-full" style={{ background: t.color }} />{t.name}</span>
                    <span className="num">{money(t.cents)} <span className="text-muted">{mixTotal ? Math.round((t.cents / mixTotal) * 100) : 0}%</span></span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </Card>
      </div>

      <Performance
        db={db}
        holdings={allHoldings}
        accounts={account ? investAccounts.filter((a) => a.id === Number(account)) : investAccounts}
        range={range}
        bench={bench}
        today={todayIso()}
        query={account ? { account } : {}}
        colorOrder={investAccounts.map((a) => a.id)}
        selectedId={account ? Number(account) : null}
      />
    </>
  );
}
