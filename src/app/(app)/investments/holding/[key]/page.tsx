import Link from 'next/link';
import { PriceChart } from '@/components/Charts';
import { EditableHolding } from '@/components/EditableHolding';
import { Gain, priceFormat, sharesLabel } from '@/components/HoldingLine';
import { Card, Empty, Money, PageHeader } from '@/components/ui';
import { getDb } from '@/db';
import { money, shortDate, todayIso } from '@/lib/format';
import { groupByTicker, matchesHoldingKey } from '@/lib/holding-groups';
import { institutionColor } from '@/lib/institutions';
import { rangeStart } from '@/lib/performance';
import { requireUser } from '@/server/auth';
import { priceSourceNote } from '@/lib/live-prices';
import { listLiveHoldings, listWatchlist } from '@/server/quotes';
import { myFeatures } from '@/server/features';
import { normalizeSymbol } from '@/lib/quotes';
import { WatchButton } from '@/components/WatchButton';
import { listManualHoldings } from '@/server/manual-holdings';
import { priceSeries, priceSymbol } from '@/server/prices';

export const metadata = { title: 'Holding' };

const centsPrice = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });

/** One ticker (or a security with no ticker) across every account that holds it. */
export default async function HoldingPage({ params, searchParams }: { params: Promise<{ key: string }>; searchParams: Promise<{ from?: string }> }) {
  const user = await requireUser();
  const [{ key: rawKey }, { from }] = await Promise.all([params, searchParams]);
  const key = decodeURIComponent(rawKey);
  const fromAccount = Number(from) > 0 ? Number(from) : null;
  const db = await getDb();
  const [plaid, allManual, features, watched] = await Promise.all([
    listLiveHoldings(db),
    listManualHoldings(db),
    myFeatures(),
    listWatchlist(db, user.id),
  ]);
  // Same rule as the Investments page: holdings you entered count only where the brokerage sends none.
  const reported = new Set(plaid.map((h) => h.accountId));
  const manual = allManual.filter((h) => !reported.has(h.accountId));
  const manualIds = new Set(manual.map((h) => h.securityId));
  const all = [...plaid, ...manual];
  const matched = all.filter((h) => matchesHoldingKey(h, key, priceSymbol(h.ticker, h.type, h.isCash)));

  const back = fromAccount ? (
    <Link href={`/investments?account=${fromAccount}`} className="flex min-h-11 items-center text-sm font-medium text-accent">
      ← Back to the account
    </Link>
  ) : (
    <Link href="/investments?view=ticker" className="flex min-h-11 items-center text-sm font-medium text-accent">
      ← All holdings
    </Link>
  );

  if (matched.length === 0) {
    return (
      <>
        <PageHeader title={key.startsWith('name:') ? 'Holding' : key} actions={back} />
        <Card>
          <Empty>No account holds this right now.</Empty>
        </Card>
      </>
    );
  }

  // BRK.B at one brokerage and BRK-B at another are the same holding here.
  const ticker = matched[0]!.ticker;
  const group = groupByTicker(matched.map((h) => ({ ...h, ticker })))[0]!;
  const totalHeld = all.reduce((s, h) => s + h.valueCents, 0);
  const brokerage = plaid.filter((h) => matched.includes(h));
  const priceNote = priceSourceNote(brokerage);
  // What the brokerage last said, shown under the live price when they differ.
  const reportedBy = brokerage.find((h) => h.live && !h.isCash);
  const symbol = priceSymbol(ticker, matched[0]!.type, group.isCash);
  // Add or remove it on your watchlist (Home's Investment watch), while that feature is on.
  const watchSymbol = features.has('investmentWatch') && symbol ? normalizeSymbol(symbol) : null;
  const watching = watchSymbol !== null && watched.some((w) => w.symbol === watchSymbol);
  const today = todayIso();
  const closes = symbol ? ((await priceSeries(db, [symbol], rangeStart('1Y', today))).get(symbol) ?? []) : [];
  const yearChange = closes.length > 1 ? closes.at(-1)!.close / closes[0]!.close - 1 : null;
  // The account you came from goes first.
  const positions = fromAccount ? [...group.positions].sort((a, b) => Number(b.accountId === fromAccount) - Number(a.accountId === fromAccount)) : group.positions;

  const stat = (label: string, value: React.ReactNode) => (
    <div className="rounded-xl bg-surface-2 p-3">
      <dt className="text-xs text-muted">{label}</dt>
      <dd className="num mt-0.5 font-semibold">{value}</dd>
    </div>
  );

  return (
    <>
      <PageHeader
        title={group.ticker ?? (group.isCash ? 'Cash' : group.name)}
        subtitle={
          <>
            {group.name}
            {priceNote && <span className="block text-xs">{priceNote}</span>}
          </>
        }
        actions={back}
      />

      <Card className="mb-4">
        <div className="mb-3">
          <p className="text-xs text-muted">Value</p>
          <Money cents={group.valueCents} className="block text-3xl font-bold tracking-tight" />
          <Gain gain={group.gainCents} cost={group.costCents} className="block text-sm" />
        </div>
        <dl className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          {!group.isCash && stat('Shares you own', sharesLabel(group.quantity))}
          {!group.isCash &&
            stat(
              'Price',
              <>
                {priceFormat.format(group.price)}
                {reportedBy && Math.abs(reportedBy.brokeragePrice - group.price) >= 0.005 && (
                  <span className="block text-[11px] font-normal text-muted">
                    Brokerage: {priceFormat.format(reportedBy.brokeragePrice)}
                    {reportedBy.brokeragePriceDate && ` on ${shortDate(reportedBy.brokeragePriceDate)}`}
                  </span>
                )}
              </>,
            )}
          {!group.isCash && stat('Avg cost / share', group.avgCost !== null ? centsPrice.format(group.avgCost) : '—')}
          {!group.isCash && stat('Cost basis', group.gainCents !== null ? money(group.costCents) : '—')}
          {stat('Accounts', group.positions.length)}
          {stat('Of your holdings', totalHeld > 0 ? `${Math.round((group.valueCents / totalHeld) * 100)}%` : '—')}
        </dl>
        {group.missingCost && <p className="mt-2 text-xs text-muted">Gain leaves out accounts that don&apos;t report a cost basis.</p>}
        {watchSymbol && (
          <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-line pt-3">
            <WatchButton symbol={watchSymbol} watching={watching} />
            {!features.has('agent') && (
              <Link href="/#watchlist" className="flex min-h-11 items-center text-sm font-medium text-accent">
                Your watchlist on Home →
              </Link>
            )}
          </div>
        )}
      </Card>

      {closes.length > 1 && (
        <Card
          className="mb-4"
          title="Last 12 months"
          action={
            yearChange !== null && (
              <span className={`num text-sm font-semibold ${yearChange < 0 ? 'text-neg' : 'text-pos'}`}>
                {yearChange >= 0 ? '+' : ''}
                {(yearChange * 100).toFixed(1)}%
              </span>
            )
          }
        >
          <PriceChart points={closes} label={`${symbol} daily closes over the last 12 months`} />
        </Card>
      )}

      <Card title="Held in">
        <ul className="divide-y divide-line">
          {positions.map((p) => {
            const color = institutionColor(p.institutionName);
            const gain = p.costBasisCents === null || p.isCash ? null : p.valueCents - p.costBasisCents;
            const entered = manualIds.has(p.securityId) ? manual.find((m) => m.securityId === p.securityId) : undefined;
            const row = (
              <Link href={`/investments?account=${p.accountId}`} className="flex min-h-12 min-w-0 flex-1 items-center gap-3">
                <span className="h-10 w-1.5 shrink-0 rounded-full" style={{ background: color }} aria-hidden />
                <span className="min-w-0 flex-1">
                  <span className="flex items-start gap-2">
                    <span className="line-clamp-2 min-w-0 flex-1 text-sm leading-snug">
                      <span className="font-medium" style={{ color }}>{p.institutionName ?? 'Manual'}</span> {p.accountName}
                    </span>
                    <Money cents={p.valueCents} className="shrink-0 text-sm font-semibold" />
                  </span>
                  <span className="mt-0.5 flex flex-wrap items-baseline gap-x-3 text-xs text-muted">
                    {!p.isCash && <span className="num whitespace-nowrap font-medium text-ink">{sharesLabel(p.quantity)}</span>}
                    {p.costBasisCents !== null && !p.isCash && p.quantity > 0 && (
                      <span className="num whitespace-nowrap">cost {centsPrice.format(p.costBasisCents / 100 / p.quantity)}/sh</span>
                    )}
                    <Gain gain={gain} cost={p.costBasisCents ?? 0} className="ml-auto whitespace-nowrap" />
                  </span>
                  {(entered || p.edited) && (
                    <span className="mt-0.5 block text-xs text-muted">{entered ? `${entered.percent}% of the account, entered by you` : 'edited by you'}</span>
                  )}
                </span>
              </Link>
            );
            return entered ? (
              <li key={`${p.accountId}-${p.securityId}`} className="flex items-center gap-3 py-3">
                {row}
              </li>
            ) : (
              <EditableHolding
                key={`${p.accountId}-${p.securityId}-${p.quantity}-${p.costBasisCents}`}
                accountId={p.accountId}
                securityId={p.securityId}
                name={`${p.name} in ${p.accountName}`}
                institution={p.institutionName ?? 'The brokerage'}
                isCash={p.isCash}
                quantity={p.quantity}
                costBasisCents={p.costBasisCents}
                edited={p.edited}
              >
                {row}
              </EditableHolding>
            );
          })}
        </ul>
        <p className="mt-2 text-xs text-muted">Tap an account to open it. Edit corrects the shares or cost if your brokerage hasn&apos;t caught up yet.</p>
      </Card>
    </>
  );
}
