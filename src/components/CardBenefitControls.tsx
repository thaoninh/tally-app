'use client';

import { offline } from '@/lib/friendly-error';
import { useState, useTransition } from 'react';
import { chooseCardPerk, chooseCardProduct } from '@/app/actions';
import { useToast } from './Feedback';

/** Picks which card product an account is (Plaid often names a card just "CREDIT CARD"). */
export function CardProductPicker({
  accountId,
  value,
  guessed,
  options,
}: {
  accountId: number;
  value: string | null;
  guessed: boolean;
  options: { key: string; name: string }[];
}) {
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  return (
    <label className="mt-2 flex flex-wrap items-center gap-2 text-xs text-muted">
      <span>Card{guessed && value ? ' (guessed)' : ''}:</span>
      <select
        aria-label="Which card this is"
        disabled={pending}
        defaultValue={value ?? ''}
        onChange={(e) =>
          start(async () => {
            setError(null);
            const result = await chooseCardProduct(accountId, e.target.value || null).catch(offline);
            if (!result.ok) setError(result.error);
          })
        }
        className="min-h-11 rounded-lg border border-line bg-surface px-2 text-sm text-ink"
      >
        <option value="">{value ? 'Let Tally guess' : 'Not sure — pick the card'}</option>
        {options.map((o) => (
          <option key={o.key} value={o.key}>
            {o.name}
          </option>
        ))}
        <option value="other">Another card (not listed)</option>
      </select>
      {error && <span className="text-neg">{error}</span>}
    </label>
  );
}

/** "Do you use this perk?" for a perk that leaves no transaction (lounges, Apple TV, DashPass). */
export function PerkToggle({ accountId, benefitKey, using, label }: { accountId: number; benefitKey: string; using: boolean | null; label: string }) {
  const [pending, start] = useTransition();
  const [value, setValue] = useState(using);
  const toast = useToast();
  const choose = (next: boolean | null) =>
    start(async () => {
      const before = value;
      setValue(next);
      const result = await chooseCardPerk(accountId, benefitKey, next).catch(offline);
      if (!result.ok) {
        setValue(before);
        toast.error(result.error);
      }
    });
  const button = (on: boolean, text: string) => (
    <button
      type="button"
      disabled={pending}
      aria-pressed={value === on}
      onClick={() => choose(value === on ? null : on)}
      className={`min-h-11 rounded-lg px-3 text-xs font-medium transition disabled:opacity-50 ${
        value === on ? (on ? 'bg-pos/15 text-pos' : 'bg-surface-2 text-ink') : 'text-muted hover:bg-surface-2'
      }`}
    >
      {text}
    </button>
  );
  return (
    <div className="mt-1 inline-flex rounded-xl border border-line p-0.5" role="group" aria-label={`Do you use ${label}?`}>
      {button(true, 'I use this')}
      {button(false, 'Not using')}
    </div>
  );
}
