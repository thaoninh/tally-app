'use client';

import { offline } from '@/lib/friendly-error';
import { Pencil, Plus, Trash2 } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import { removeManualHolding, saveManualHolding } from '@/app/actions';
import { useAction, useConfirm } from './Feedback';
import { buttonClass } from './ui';

export type ManualHoldingItem = { manualId: number; name: string; ticker: string | null; type: string | null; percent: number; shares: number | null; valueCents: number };

const TYPES: { value: string; label: string }[] = [
  { value: 'mutual fund', label: 'Fund' },
  { value: 'etf', label: 'ETF' },
  { value: 'equity', label: 'Stock' },
  { value: 'fixed income', label: 'Bond' },
  { value: 'cash', label: 'Cash' },
  { value: '', label: 'Other' },
];
const field = 'w-full rounded-xl border border-line bg-surface px-3 py-2 text-base outline-none focus:border-accent sm:text-sm';
const usd = (cents: number) => new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(cents / 100);
const num = (text: string) => {
  const clean = text.replace(/[%,\s]/g, '');
  if (!clean) return null;
  const n = Number(clean);
  return Number.isFinite(n) ? n : NaN;
};

type Draft = { name: string; ticker: string; type: string; percent: string; shares: string };

function HoldingForm({
  accountId,
  balanceCents,
  item,
  remaining,
  onDone,
}: {
  accountId: number;
  balanceCents: number;
  item?: ManualHoldingItem;
  remaining: number;
  onDone: () => void;
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [d, setD] = useState<Draft>({
    name: item?.name ?? '',
    ticker: item?.ticker ?? '',
    type: item?.type ?? 'mutual fund',
    percent: item ? String(item.percent) : String(Math.max(0, Math.round(remaining * 100) / 100) || ''),
    shares: item?.shares ? String(item.shares) : '',
  });
  const set = (key: keyof Draft) => (e: { target: { value: string } }) => setD({ ...d, [key]: e.target.value });
  const percent = num(d.percent);
  const preview = percent && percent > 0 ? Math.round((balanceCents * percent) / 100) : null;

  const save = () =>
    start(async () => {
      setError(null);
      const shares = num(d.shares);
      if (!d.name.trim()) return setError('Enter the fund or stock name, as your statement shows it');
      if (percent === null || Number.isNaN(percent) || percent <= 0 || percent > 100) return setError('Enter its share of the account, from 0.01 to 100%');
      if (Number.isNaN(shares)) return setError('Shares must be a number, or leave it blank');
      const result = await saveManualHolding(accountId, item?.manualId ?? null, {
        name: d.name,
        ticker: d.ticker.trim() || null,
        type: (d.type || null) as 'mutual fund' | 'etf' | 'equity' | 'fixed income' | 'cash' | null,
        percent,
        shares: shares && shares > 0 ? shares : null,
      }).catch(offline);
      if (!result.ok) return setError(result.error);
      router.refresh();
      onDone();
    });

  return (
    <form
      className="space-y-3 rounded-xl border border-line bg-surface-2 p-3"
      onSubmit={(e) => {
        e.preventDefault();
        save();
      }}
    >
      <div className="grid gap-3 sm:grid-cols-[2fr_1fr]">
        <label className="block text-sm">
          <span className="mb-1 block font-medium">Fund or stock</span>
          <input value={d.name} onChange={set('name')} placeholder="FID FRDM BLND 2040 T" className={field} autoFocus />
        </label>
        <label className="block text-sm">
          <span className="mb-1 block font-medium">Ticker (optional)</span>
          <input value={d.ticker} onChange={set('ticker')} placeholder="Blank if none" className={field} autoCapitalize="characters" />
        </label>
      </div>
      <div className="grid grid-cols-3 gap-3">
        <label className="block text-sm">
          <span className="mb-1 block font-medium">% of account</span>
          <input inputMode="decimal" value={d.percent} onChange={set('percent')} placeholder="100" className={field} />
        </label>
        <label className="block text-sm">
          <span className="mb-1 block font-medium">Shares (optional)</span>
          <input inputMode="decimal" value={d.shares} onChange={set('shares')} placeholder="1,234.567" className={field} />
        </label>
        <label className="block text-sm">
          <span className="mb-1 block font-medium">Kind</span>
          <select value={d.type} onChange={set('type')} className={field}>
            {TYPES.map((t) => (
              <option key={t.label} value={t.value}>
                {t.label}
              </option>
            ))}
          </select>
        </label>
      </div>
      <p className="text-xs text-muted">
        {preview !== null ? `Worth ${usd(preview)} today. ` : ''}Its value follows the account's balance, so it stays current after each refresh.
      </p>
      {error && (
        <p className="text-sm text-neg" role="alert">
          {error}
        </p>
      )}
      <div className="flex justify-end gap-2">
        <button type="button" className={buttonClass.ghost} onClick={onDone} disabled={pending}>
          Cancel
        </button>
        <button className={buttonClass.primary} disabled={pending}>
          {pending ? 'Saving…' : 'Save'}
        </button>
      </div>
    </form>
  );
}

/** Holdings you enter for an account whose brokerage doesn't send them. */
export function ManualHoldings({
  accountId,
  balanceCents,
  items,
}: {
  accountId: number;
  balanceCents: number;
  items: ManualHoldingItem[];
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [editing, setEditing] = useState<number | 'new' | null>(null);
  const total = items.reduce((s, i) => s + i.percent, 0);
  const remaining = 100 - total;
  const confirm = useConfirm();
  const act = useAction();

  const remove = async (item: ManualHoldingItem) => {
    const ok = await confirm({ title: `Remove ${item.name}?`, body: "It comes off this account's holdings.", confirmLabel: 'Remove', danger: true });
    if (!ok) return;
    start(async () => {
      const done = await act(() => removeManualHolding(item.manualId), { success: `${item.name} removed` });
      if (done.ok) router.refresh();
    });
  };

  return (
    <div className="mt-3 rounded-xl border border-line p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <p className="text-sm font-semibold">Holdings you entered</p>
          <p className="text-xs text-muted">
            {items.length === 0
              ? 'Add what this account holds, from your statement or the brokerage site: each fund and its % of the account.'
              : `${Math.round(total * 100) / 100}% of the account${Math.abs(remaining) > 0.01 ? (remaining > 0 ? ` · ${Math.round(remaining * 100) / 100}% not entered` : ' · more than 100%, check the shares') : ''}`}
          </p>
        </div>
        {editing === null && (
          <button type="button" className={buttonClass.secondary} onClick={() => setEditing('new')}>
            <Plus className="size-4" aria-hidden /> Add a holding
          </button>
        )}
      </div>
      {items.length > 0 && (
        <ul className="mt-2 divide-y divide-line">
          {items.map((item) =>
            editing === item.manualId ? (
              <li key={item.manualId} className="py-2">
                <HoldingForm accountId={accountId} balanceCents={balanceCents} item={item} remaining={remaining + item.percent} onDone={() => setEditing(null)} />
              </li>
            ) : (
              <li key={item.manualId} className="flex items-center gap-3 py-2 text-sm">
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-medium">
                    {item.ticker ? `${item.ticker} · ` : ''}
                    {item.name}
                  </span>
                  <span className="block text-xs text-muted">
                    {item.percent}% of the account{item.shares ? ` · ${item.shares.toLocaleString('en-US', { maximumFractionDigits: 4 })} shares` : ''}
                  </span>
                </span>
                <span className="num font-semibold">{usd(item.valueCents)}</span>
                <button type="button" className={buttonClass.ghost} onClick={() => setEditing(item.manualId)} aria-label={`Edit ${item.name}`} disabled={pending}>
                  <Pencil className="size-4" aria-hidden />
                </button>
                <button type="button" className={buttonClass.ghost} onClick={() => remove(item)} aria-label={`Remove ${item.name}`} disabled={pending}>
                  <Trash2 className="size-4" aria-hidden />
                </button>
              </li>
            ),
          )}
        </ul>
      )}
      {editing === 'new' && (
        <div className="mt-2">
          <HoldingForm accountId={accountId} balanceCents={balanceCents} remaining={remaining} onDone={() => setEditing(null)} />
        </div>
      )}
    </div>
  );
}
