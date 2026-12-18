'use client';

import { offline } from '@/lib/friendly-error';
import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import { saveCostBasis } from '@/app/actions';
import { useConfirm } from './Feedback';
import { buttonClass } from './ui';

/** "17,000" or "$17000.50" → 1700050 cents; null when it isn't a positive number. */
export function dollarsToCents(text: string): number | null {
  const clean = text.replace(/[$,\s]/g, '');
  if (!clean) return null;
  const n = Number(clean);
  return Number.isFinite(n) && n > 0 ? Math.round(n * 100) : null;
}

/** "3,120.5" → 3120.5; null when it isn't a positive number. Shares and prices can go past two decimals. */
export function parsePositive(text: string): number | null {
  const clean = text.replace(/[$,\s]/g, '');
  if (!clean) return null;
  const n = Number(clean);
  return Number.isFinite(n) && n > 0 ? n : null;
}

const asText = (n: number | null, digits?: number) => (n === null ? '' : digits === undefined ? String(n) : n.toFixed(digits));
const inputClass = 'w-full rounded-xl border border-line bg-surface px-3 py-2 text-base outline-none focus:border-accent sm:text-sm';

/**
 * For accounts the brokerage reports only as a balance: type what you put in to see the real gain.
 * Either the total, or shares × average cost (which fills the total in). Typing a total clears the other two.
 */
export function CostBasisForm({
  accountId,
  costBasisCents,
  costShares,
  costAvgPrice,
}: {
  accountId: number;
  costBasisCents: number | null;
  costShares: number | null;
  costAvgPrice: number | null;
}) {
  const router = useRouter();
  const [shares, setShares] = useState(asText(costShares));
  const [avg, setAvg] = useState(asText(costAvgPrice));
  const [total, setTotal] = useState(asText(costBasisCents === null ? null : costBasisCents / 100, 2));
  const [message, setMessage] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const confirm = useConfirm();

  // Shares or average cost changed: work the total out from them.
  const fromParts = (nextShares: string, nextAvg: string) => {
    const s = parsePositive(nextShares);
    const a = parsePositive(nextAvg);
    setTotal(s !== null && a !== null ? (Math.round(s * a * 100) / 100).toFixed(2) : '');
  };

  const save = (basis: Parameters<typeof saveCostBasis>[1]) =>
    start(async () => {
      const result = await saveCostBasis(accountId, basis).catch(offline);
      if (!result.ok) return setMessage(result.error);
      if (basis === null) {
        setShares('');
        setAvg('');
        setTotal('');
      }
      setMessage(basis === null ? 'Cleared.' : 'Saved.');
      router.refresh();
    });

  const fieldId = (name: string) => `cost-${name}-${accountId}`;

  return (
    <form
      className="mt-3 rounded-xl bg-surface-2 p-3"
      onSubmit={(e) => {
        e.preventDefault();
        if (shares.trim() || avg.trim()) {
          const s = parsePositive(shares);
          const a = parsePositive(avg);
          if (s === null) return setMessage('Enter the shares you own, such as 3,120.5.');
          if (a === null) return setMessage('Enter the average cost per share, such as 58.12.');
          return save({ shares: s, avgPrice: a });
        }
        const cents = dollarsToCents(total);
        if (cents === null) return setMessage('Enter the total you put in, such as 17,000, or the shares and average cost.');
        save({ totalCents: cents });
      }}
    >
      <p className="block text-sm font-medium">Total you put in (cost basis)</p>
      <p className="mb-2 text-xs text-muted">
        Type the shares you own and their average cost from your brokerage, and Tally works out the total. Or type the total yourself (its balance minus its
        total gain). Tally uses it to show your gain.
      </p>
      <div className="grid grid-cols-[repeat(auto-fit,minmax(9rem,1fr))] items-end gap-2 sm:max-w-xl">
        <label className="text-xs text-muted" htmlFor={fieldId('shares')}>
          Shares owned
          <input
            id={fieldId('shares')}
            inputMode="decimal"
            value={shares}
            onChange={(e) => {
              setShares(e.target.value);
              fromParts(e.target.value, avg);
            }}
            placeholder="3,120.5"
            className={`${inputClass} mt-1 text-ink`}
          />
        </label>
        <label className="text-xs text-muted" htmlFor={fieldId('avg')}>
          Average cost per share
          <input
            id={fieldId('avg')}
            inputMode="decimal"
            value={avg}
            onChange={(e) => {
              setAvg(e.target.value);
              fromParts(shares, e.target.value);
            }}
            placeholder="$58.12"
            className={`${inputClass} mt-1 text-ink`}
          />
        </label>
        <label className="text-xs text-muted" htmlFor={fieldId('total')}>
          Total
          <input
            id={fieldId('total')}
            inputMode="decimal"
            value={total}
            onChange={(e) => {
              // A typed total stands on its own.
              setTotal(e.target.value);
              setShares('');
              setAvg('');
            }}
            placeholder="$17,000.00"
            className={`${inputClass} mt-1 text-ink`}
          />
        </label>
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <button type="submit" disabled={pending} className={buttonClass.primary}>
          Save
        </button>
        {costBasisCents !== null && (
          <button type="button" disabled={pending} onClick={async () => {
              if (await confirm({ title: 'Clear what you put in?', body: 'The cost you entered for this account is removed, so its gain can’t be shown until you enter it again.', confirmLabel: 'Clear', danger: true })) save(null);
            }} className={buttonClass.ghost}>
            Clear
          </button>
        )}
      </div>
      {message && (
        <p className="mt-2 text-xs text-accent" role="status">
          {message}
        </p>
      )}
    </form>
  );
}
