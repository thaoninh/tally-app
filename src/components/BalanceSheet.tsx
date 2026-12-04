import type { AccountType } from '@/db/schema';
import { money } from '@/lib/format';

/** Monarch-style summary: what you own and what you owe, each as one bar split by kind. */
export const ASSET_KINDS: { key: string; label: string; types: AccountType[]; color: string }[] = [
  { key: 'cash', label: 'Cash', types: ['checking', 'savings'], color: '#10b981' },
  { key: 'investments', label: 'Investments', types: ['investment'], color: '#6366f1' },
  { key: 'retirement', label: 'Retirement', types: ['retirement'], color: '#8b5cf6' },
  { key: 'real_estate', label: 'Real estate', types: ['real_estate'], color: '#0ea5e9' },
  { key: 'other', label: 'Other', types: ['other'], color: '#94a3b8' },
];
export const LIABILITY_KINDS: { key: string; label: string; types: AccountType[]; color: string }[] = [
  { key: 'credit_card', label: 'Credit cards', types: ['credit_card'], color: '#f43f5e' },
  { key: 'loan', label: 'Loans & mortgages', types: ['loan'], color: '#f97316' },
  { key: 'other', label: 'Other', types: ['other'], color: '#94a3b8' },
];

type Account = { type: AccountType; balanceCents: number; hidden: boolean };

function split(accounts: Account[]) {
  const visible = accounts.filter((a) => !a.hidden);
  // An account counts as an asset when it holds money, a liability when it's owed (credit cards, loans).
  const isLiability = (a: Account) => a.type === 'credit_card' || a.type === 'loan' || a.balanceCents < 0;
  const assets = ASSET_KINDS.map((k) => ({
    ...k,
    cents: visible.filter((a) => !isLiability(a) && k.types.includes(a.type)).reduce((s, a) => s + a.balanceCents, 0),
  })).filter((k) => k.cents > 0);
  const liabilities = LIABILITY_KINDS.map((k) => ({
    ...k,
    cents: -visible
      .filter((a) => isLiability(a) && (k.types.includes(a.type) || (k.key === 'other' && a.type !== 'credit_card' && a.type !== 'loan')))
      .reduce((s, a) => s + a.balanceCents, 0),
  })).filter((k) => k.cents > 0);
  return { assets, liabilities };
}

function Side({ title, items, tone }: { title: string; items: { key: string; label: string; color: string; cents: number }[]; tone: string }) {
  const total = items.reduce((s, i) => s + i.cents, 0);
  return (
    <div>
      <div className="flex items-baseline justify-between">
        <h3 className={`text-sm font-semibold ${tone}`}>{title}</h3>
        <span className="num text-lg font-bold">{money(total)}</span>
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
                {money(i.cents)} <span className="inline-block w-11 text-right text-xs text-muted">{Math.round((i.cents / (total || 1)) * 100)}%</span>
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
