import type { AccountType } from '@/db/schema';
import { heroMoney, money, percentOf } from '@/lib/format';
import { balanceSheetOf } from '@/lib/net-worth';

/** Monarch-style summary: what you own and what you owe, each as one bar split by kind. */
const ASSET_COLORS: Record<string, string> = {
  cash: '#10b981',
  investments: '#6366f1',
  retirement: '#8b5cf6',
  real_estate: '#0ea5e9',
  other: '#94a3b8',
};
const LIABILITY_COLORS: Record<string, string> = { credit_card: '#f43f5e', loan: '#f97316', other: '#94a3b8' };

type Account = { type: AccountType; balanceCents: number; hidden: boolean };

/** The same split as Home and every assistant answer (`balanceSheetOf`), with each kind's color. */
function split(accounts: Account[]) {
  const sheet = balanceSheetOf(accounts);
  return {
    assets: sheet.assets.map((k) => ({ ...k, color: ASSET_COLORS[k.key] ?? '#94a3b8' })),
    liabilities: sheet.liabilities.map((k) => ({ ...k, color: LIABILITY_COLORS[k.key] ?? '#94a3b8' })),
  };
}

function Side({ title, items, tone }: { title: string; items: { key: string; label: string; color: string; cents: number }[]; tone: string }) {
  const total = items.reduce((s, i) => s + i.cents, 0);
  return (
    <div>
      <div className="flex items-baseline justify-between">
        <h3 className={`text-sm font-semibold ${tone}`}>{title}</h3>
        <span className="num text-lg font-bold">{heroMoney(total)}</span>
      </div>
      <div className="mt-2 flex h-4 overflow-hidden rounded-full bg-surface-2" role="img" aria-label={`${title} by kind`}>
        {items.map((i) => (
          <span key={i.key} style={{ width: `${(i.cents / (total || 1)) * 100}%`, background: i.color }} title={`${i.label} ${money(i.cents)}`} />
        ))}
      </div>
      {items.length === 0 ? (
        <p className="mt-2 text-sm text-muted">None</p>
      ) : (
        <ul className="mt-3 space-y-1.5 text-sm">
          {items.map((i) => (
            <li key={i.key} className="flex items-center justify-between gap-2">
              <span className="flex items-center gap-2">
                <span className="size-2.5 rounded-full" style={{ background: i.color }} aria-hidden />
                {i.label}
              </span>
              <span className="num">
                {money(i.cents)} <span className="inline-block w-12 text-right text-xs text-muted">{percentOf(i.cents, total)}</span>
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export function BalanceSheet({ accounts }: { accounts: Account[] }) {
  const { assets, liabilities } = split(accounts);
  return (
    <div className="grid gap-6 sm:grid-cols-2">
      <Side title="Assets" items={assets} tone="text-emerald-600 dark:text-emerald-400" />
      <Side title="Liabilities" items={liabilities} tone="text-rose-600 dark:text-rose-400" />
    </div>
  );
}
