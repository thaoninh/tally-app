import Link from 'next/link';
import { ChevronDown } from 'lucide-react';
import { Gain, HoldingLine } from '@/components/HoldingLine';
import { Money } from '@/components/ui';
import { groupByAccount, groupByTicker, holdingHref, holdingMetrics, sortHoldings, tickerKey, type HoldingSort } from '@/lib/holding-groups';
import { institutionColor } from '@/lib/institutions';
import type { HoldingRow } from '@/server/data';

export type HoldingsView = 'account' | 'ticker';

type Row = Pick<
  HoldingRow,
  'accountId' | 'accountName' | 'institutionName' | 'securityId' | 'ticker' | 'name' | 'isCash' | 'quantity' | 'price' | 'valueCents' | 'costBasisCents' | 'edited'
>;

/** "By account" / "By ticker" switch. Keeps the chosen period and benchmark. */
export function HoldingsViewSwitch({ view, query }: { view: HoldingsView; query: Record<string, string> }) {
  const href = (v: HoldingsView) => {
    const next = new URLSearchParams(query);
    if (v === 'account') next.delete('view');
    else next.set('view', v);
    const s = next.toString();
    return s ? `?${s}` : '?';
  };
  const tab = (v: HoldingsView, label: string) => (
    <Link
      href={href(v)}
      scroll={false}
      aria-current={view === v ? 'page' : undefined}
      className={`flex min-h-11 items-center rounded-lg px-3 text-sm font-medium transition ${
        view === v ? 'bg-surface text-ink shadow-sm' : 'text-muted hover:text-ink'
      }`}
    >
      {label}
    </Link>
  );
  return (
    <nav aria-label="Group holdings" className="inline-flex rounded-xl bg-surface-2 p-1">
      {tab('account', 'By account')}
      {tab('ticker', 'By ticker')}
    </nav>
  );
}

const summaryClass = 'flex min-h-14 cursor-pointer list-none items-center gap-3 py-3 [&::-webkit-details-marker]:hidden';
const chevron = <ChevronDown className="size-4 shrink-0 text-muted transition group-open:rotate-180" aria-hidden />;

/** Holdings grouped by account: each account opens to what it holds; each holding opens its detail page. */
export function HoldingsByAccount({ rows, query, total, sort }: { rows: Row[]; query: Record<string, string>; total: number; sort: HoldingSort }) {
  const accountLabel = (g: { institutionName: string | null; accountName: string }) => `${g.institutionName ?? 'Manual'} ${g.accountName}`;
  const groups = sortHoldings(groupByAccount(rows), sort, (g) => ({ ...g, name: accountLabel(g) }));
  return (
    <ul className="divide-y divide-line">
      {groups.map((g) => {
        const color = institutionColor(g.institutionName);
        return (
          <li key={g.accountId}>
            <details className="group" open={groups.length === 1}>
              <summary className={summaryClass}>
                <span className="h-10 w-1.5 shrink-0 rounded-full" style={{ background: color }} aria-hidden />
                <span className="min-w-0 flex-1">
                  <span className="line-clamp-2 text-sm font-semibold leading-snug">{g.accountName}</span>
                  <span className="block text-xs text-muted">
                    <span className="font-medium" style={{ color }}>{g.institutionName ?? 'Manual'}</span>
                    {` · ${g.holdings.length} holding${g.holdings.length === 1 ? '' : 's'}`}
                    {total > 0 && ` · ${Math.round((g.valueCents / total) * 100)}%`}
                  </span>
                </span>
                <span className="shrink-0 text-right">
                  <Money cents={g.valueCents} className="block text-sm font-semibold" />
                  <Gain gain={g.gainCents} cost={g.costCents} className="block text-xs" />
                </span>
                {chevron}
              </summary>
              <ul className="mb-3 divide-y divide-line rounded-xl bg-surface-2/60 px-2 sm:px-3">
                {sortHoldings(g.holdings, sort, (h) => holdingMetrics(h)).map((h) => (
                  <li key={h.securityId}>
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
                      note={h.edited ? 'edited by you' : undefined}
                    />
                  </li>
                ))}
              </ul>
              <p className="mb-3 flex flex-wrap gap-x-4 gap-y-1 text-sm">
                <Link href={`?${new URLSearchParams({ ...query, account: String(g.accountId) })}`} className="flex min-h-11 items-center font-medium text-accent">
                  Open this account →
                </Link>
                {g.missingCost && <span className="self-center text-xs text-muted">Gain leaves out holdings with no cost basis</span>}
              </p>
            </details>
          </li>
        );
      })}
    </ul>
  );
}

/** Holdings added up by ticker across every account; each opens its detail page (shares, cost, every account holding it). */
export function HoldingsByTicker({ rows, total, sort }: { rows: Row[]; total: number; sort: HoldingSort }) {
  const groups = sortHoldings(groupByTicker(rows), sort, (g) => ({ ...g, name: g.ticker ?? g.name }));
  return (
    <ul className="divide-y divide-line">
      {groups.map((g) => {
        const accounts = g.positions.length;
        return (
          <li key={g.key}>
            <HoldingLine
              href={holdingHref(g.key)}
              ticker={g.ticker}
              name={g.name}
              isCash={g.isCash}
              quantity={g.quantity}
              price={g.price}
              valueCents={g.valueCents}
              gainCents={g.gainCents}
              costCents={g.costCents}
              note={`${accounts} account${accounts === 1 ? '' : 's'}${total > 0 ? ` · ${Math.round((g.valueCents / total) * 100)}%` : ''}`}
              dots={g.positions.map((p) => institutionColor(p.institutionName))}
            />
          </li>
        );
      })}
    </ul>
  );
}
