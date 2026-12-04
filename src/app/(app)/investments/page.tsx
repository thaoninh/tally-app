import Link from 'next/link';
import { Donut } from '@/components/Charts';
import { AccountSwitcher } from '@/components/AccountSwitcher';
import { ConnectButton } from '@/components/ConnectButton';
import { CostBasisForm } from '@/components/CostBasisForm';
import { SyncButton } from '@/components/SyncButton';
import { Card, Empty, Money, PageHeader } from '@/components/ui';
import { getDb } from '@/db';
import { money, shortDate, timeAgo, todayIso } from '@/lib/format';
import { RANGES, type Range } from '@/lib/performance';
import { BENCHMARKS } from '@/server/prices';
import { accountKind, Performance } from './Performance';
import { HoldingsByAccount, HoldingsByTicker, HoldingsViewSwitch, type HoldingsView } from './HoldingsList';
import { HoldingsSort } from './HoldingsSort';
import { holdingHref, holdingMetrics, sortHoldings, tickerKey } from '@/lib/holding-groups';
import { getHoldingsSort } from '@/server/mutations';
import { institutionColor } from '@/lib/institutions';
import { requireUser } from '@/server/auth';
import { listAccounts, listConnections, type HoldingRow } from '@/server/data';
import { listLiveHoldings } from '@/server/quotes';
import { priceSourceNote } from '@/lib/live-prices';
import { listManualHoldings } from '@/server/manual-holdings';
import { investmentTotals } from '@/lib/investment-totals';
import { ManualHoldings } from '@/components/ManualHoldings';
import { HoldingLine } from '@/components/HoldingLine';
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
const pct = (v: number) => `${v >= 0 ? '+' : ''}${(v * 100).toFixed(1)}%`;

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
  const [allHoldings, accounts, connections, allManual, sort] = await Promise.all([
    listLiveHoldings(db),
    listAccounts(db),
    listConnections(db),
    listManualHoldings(db),
    getHoldingsSort(db, user.id),
  ]);
  const investAccounts = accounts.filter((a) => !a.hidden && (a.type === 'investment' || a.type === 'retirement'));
  // Holdings from the brokerage. Gain, cost and performance use only these.
  const holdings = account ? allHoldings.filter((h) => h.accountId === Number(account)) : allHoldings;
  // Holdings you entered count only for accounts the brokerage sends none for.
  const reported = new Set(allHoldings.map((h) => h.accountId));
  const manual = allManual.filter((h) => !reported.has(h.accountId) && (!account || h.accountId === Number(account)));
  const shown = [...holdings, ...manual].sort((a, b) => b.valueCents - a.valueCents);
  const manualIds = new Set(manual.map((h) => h.securityId));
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
  const { costCents: cost, gainCents: gain } = investmentTotals(inView, holdings);
  // An account with no holdings has no cost from the brokerage; use what you typed in, if anything.
  const manualCost = selected && holdings.length === 0 ? selected.costBasisCents : null;
  const tileCost = manualCost ?? cost;
  const tileGain = manualCost !== null ? selected!.balanceCents - manualCost : gain;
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

  return (
    <>
      <PageHeader
        title="Investments"
        subtitle={priceNote ?? undefined}
        actions={<SyncButton />}
      />
      <div className="mb-4 flex flex-wrap gap-3">
        <div className="card min-w-[16rem] flex-[2_1_20rem] p-4">
          <p className="text-xs text-muted">Total value</p>
          <p className="num whitespace-nowrap text-3xl font-bold tracking-tight">{money(value)}</p>
          {!account && retirement > 0 && <p className="text-xs text-muted">{money(retirement)} in retirement accounts</p>}
        </div>
        <div className="card min-w-[11rem] flex-[1_1_11rem] p-4">
          <p className="text-xs text-muted">Gain</p>
          <p className={`num whitespace-nowrap text-xl font-bold ${gain < 0 ? 'text-neg' : 'text-pos'}`}>{money(gain)}</p>
          <p className="text-xs text-muted">{cost > 0 ? `${pct(gain / cost)} on cost` : 'No cost basis'}</p>
        </div>
        <div className="card min-w-[11rem] flex-[1_1_11rem] p-4">
          <p className="text-xs text-muted">Holdings</p>
          <p className="num text-xl font-bold">{shown.length}</p>
          <p className="text-xs text-muted">in {account ? 1 : investAccounts.length} account{investAccounts.length === 1 || account ? '' : 's'}</p>
        </div>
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
                <dd className={`num font-semibold ${tileCost > 0 ? (tileGain < 0 ? 'text-neg' : 'text-pos') : ''}`}>{tileCost > 0 ? `${money(tileGain)} · ${pct(tileGain / tileCost)}` : '—'}</dd>
                {manualCost !== null && <dd className="text-[11px] text-muted">From the amount you entered</dd>}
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
            {holdings.length === 0 && <CostBasisForm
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
          {shown.length > 0 && <HoldingsSort key={`${sort.key}:${sort.dir}`} sort={sort} />}
          {shown.length === 0 ? (
            <Empty>No holdings in this account.</Empty>
          ) : !account && view === 'ticker' ? (
            <HoldingsByTicker rows={shown} total={held} sort={sort} />
          ) : !account ? (
            <HoldingsByAccount rows={shown} query={keep} total={held} sort={sort} />
          ) : (
            <ul className="divide-y divide-line">
              {sortHoldings(shown, sort, (h) => holdingMetrics(h)).map((h) => {
                const entered = manualIds.has(h.securityId) ? manual.find((m) => m.securityId === h.securityId) : undefined;
                return (
                  <li key={`${h.accountId}-${h.securityId}`}>
                    <HoldingLine
                      href={holdingHref(tickerKey(h), h.accountId)}
                      ticker={h.ticker}
                      name={h.name}
                      isCash={h.isCash}
                      quantity={h.quantity}
                      price={h.price}
                      valueCents={h.valueCents}
                      gainCents={h.costBasisCents === null || h.isCash ? null : h.valueCents - h.costBasisCents}
                      costCents={h.costBasisCents ?? 0}
                      color={institutionColor(h.institutionName)}
                      note={entered ? `${entered.percent}% of the account · entered by you` : h.edited ? 'edited by you' : undefined}
                    />
                  </li>
                );
              })}
            </ul>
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
