'use client';

import { offline } from '@/lib/friendly-error';
import { useRouter } from 'next/navigation';
import { useState, useTransition, type ReactNode } from 'react';
import { saveHoldingOverride } from '@/app/actions';
import type { HoldingEdit } from '@/lib/holding-override';
import { buttonClass } from './ui';

/** "1,234.5" or "$12" → the number; null when blank; NaN when it isn't a number of 0 or more. */
export function parseAmount(text: string): number | null {
  const clean = text.replace(/[$,\s]/g, '');
  if (!clean) return null;
  const n = Number(clean);
  return Number.isFinite(n) && n >= 0 ? n : NaN;
}

const inputClass = 'mt-1 w-full rounded-xl border border-line bg-surface px-3 py-2 text-base text-ink outline-none focus:border-accent sm:text-sm';
const shares = new Intl.NumberFormat('en-US', { maximumFractionDigits: 6 });
const dollars = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });

/**
 * A brokerage holding with an Edit button: correct its shares (a sale the brokerage hasn't sent yet)
 * or its cost basis. Fields left at the brokerage's numbers stay the brokerage's.
 */
export function EditableHolding({
  accountId,
  securityId,
  name,
  institution,
  isCash,
  quantity,
  costBasisCents,
  edited,
  children,
}: {
  accountId: number;
  securityId: number;
  name: string;
  institution: string;
  isCash: boolean;
  quantity: number;
  costBasisCents: number | null;
  edited: HoldingEdit | null;
  children: ReactNode;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [sharesText, setSharesText] = useState(String(quantity));
  const [totalText, setTotalText] = useState(costBasisCents === null ? '' : (costBasisCents / 100).toFixed(2));
  const [perShareText, setPerShareText] = useState('');
  const [message, setMessage] = useState<string | null>(null);
  const [pending, start] = useTransition();

  const brokerShares = edited?.plaidQuantity ?? quantity;
  const brokerCost = edited ? edited.plaidCostBasisCents : costBasisCents;

  const save = (input: Parameters<typeof saveHoldingOverride>[2]) =>
    start(async () => {
      const result = await saveHoldingOverride(accountId, securityId, input).catch(offline);
      if (!result.ok) return setMessage(result.error);
      setMessage(null);
      setOpen(false);
      router.refresh();
    });

  // Cost per share typed: show the total it makes with the shares above.
  const totalFrom = (nextShares: string, nextPerShare: string) => {
    const s = parseAmount(nextShares);
    const p = parseAmount(nextPerShare);
    if (p === null || Number.isNaN(p)) return;
    const count = s === null || Number.isNaN(s) ? brokerShares : s;
    setTotalText((Math.round(count * p * 100) / 100).toFixed(2));
  };

  const submit = () => {
    const s = parseAmount(sharesText);
    if (Number.isNaN(s)) return setMessage('Enter the shares you own, such as 120.5, or 0 if you sold them all.');
    const quantityOut = s === null || Math.abs(s - brokerShares) < 1e-6 ? null : s;
    if (isCash) return save({ quantity: quantityOut, cost: null });
    const per = parseAmount(perShareText);
    if (Number.isNaN(per)) return setMessage('Enter the cost per share, such as 58.12.');
    if (per !== null) return save({ quantity: quantityOut, cost: { perShare: per } });
    const total = parseAmount(totalText);
    if (Number.isNaN(total)) return setMessage('Enter the total you paid, such as 17,000.');
    const totalCents = total === null ? null : Math.round(total * 100);
    save({ quantity: quantityOut, cost: totalCents === null || totalCents === brokerCost ? null : { totalCents } });
  };

  const fieldId = (field: string) => `holding-${field}-${accountId}-${securityId}`;

  return (
    <li className="py-3">
      <div className="flex items-center gap-3">
        {children}
        <button
          type="button"
          className={`${buttonClass.ghost} min-h-11 shrink-0`}
          onClick={() => {
            setOpen(!open);
            setMessage(null);
          }}
          aria-expanded={open}
          aria-label={`Edit ${name}`}
        >
          {open ? 'Close' : 'Edit'}
        </button>
      </div>
      {open && (
        <form
          className="mt-3 rounded-xl bg-surface-2 p-3"
          onSubmit={(e) => {
            e.preventDefault();
            submit();
          }}
        >
          <p className="mb-2 text-xs text-muted">
            {institution} says {shares.format(brokerShares)} shares
            {!isCash && (brokerCost === null ? ', no cost basis' : `, cost ${dollars.format(brokerCost / 100)}`)}. Your numbers are used until{' '}
            {institution} sends new ones for this holding, then theirs come back.
          </p>
          <div className="grid grid-cols-[repeat(auto-fit,minmax(9rem,1fr))] items-end gap-2 sm:max-w-xl">
            <label className="text-xs text-muted" htmlFor={fieldId('shares')}>
              Shares you own
              <input
                id={fieldId('shares')}
                inputMode="decimal"
                value={sharesText}
                onChange={(e) => {
                  setSharesText(e.target.value);
                  totalFrom(e.target.value, perShareText);
                }}
                className={inputClass}
              />
            </label>
            {!isCash && (
              <>
                <label className="text-xs text-muted" htmlFor={fieldId('per')}>
                  Cost per share
                  <input
                    id={fieldId('per')}
                    inputMode="decimal"
                    value={perShareText}
                    onChange={(e) => {
                      setPerShareText(e.target.value);
                      totalFrom(sharesText, e.target.value);
                    }}
                    placeholder="$58.12"
                    className={inputClass}
                  />
                </label>
                <label className="text-xs text-muted" htmlFor={fieldId('total')}>
                  Total cost basis
                  <input
                    id={fieldId('total')}
                    inputMode="decimal"
                    value={totalText}
                    onChange={(e) => {
                      // A typed total stands on its own.
                      setTotalText(e.target.value);
                      setPerShareText('');
                    }}
                    placeholder="$17,000.00"
                    className={inputClass}
                  />
                </label>
              </>
            )}
          </div>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <button type="submit" disabled={pending} className={buttonClass.primary}>
              Save
            </button>
            {edited && (
              <button type="button" disabled={pending} onClick={() => save({ quantity: null, cost: null })} className={buttonClass.ghost}>
                Use {institution}&apos;s numbers
              </button>
            )}
          </div>
          {message && (
            <p className="mt-2 text-xs text-neg" role="status">
              {message}
            </p>
          )}
        </form>
      )}
    </li>
  );
}
