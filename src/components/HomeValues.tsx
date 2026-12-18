'use client';

import { offline } from '@/lib/friendly-error';
import { Check } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import { chooseHomeValue } from '@/app/actions';
import { money, shortDate } from '@/lib/format';
import type { MortgageRow } from '@/server/loans';
import { HomeValueRefresh } from './HomeValueRefresh';
import { Money } from './ui';

type Home = NonNullable<MortgageRow['home']>;
type Source = Home['valueSource'];

const day = (d: Date | string | null) => (d ? shortDate(new Date(d).toISOString().slice(0, 10)) : '');

export function HomeValues({ home, rentcastOn, usage }: { home: Home; rentcastOn: boolean; usage: { used: number; limit: number } }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);

  const options: { source: Source; label: string; cents: number | null; note: string; problem: string | null; tint: string }[] = [
    {
      source: 'manual',
      label: 'Your value',
      cents: home.manualValueCents,
      note: home.manualValueCents !== null ? `Entered ${home.manualDate ? shortDate(home.manualDate) : ''}` : 'Not set · add it with Edit',
      problem: null,
      tint: 'from-violet-500/15 to-violet-500/0 text-violet-600 dark:text-violet-300',
    },
    {
      source: 'rentcast',
      label: 'RentCast estimate',
      cents: home.estimateCents,
      note:
        home.estimateCents !== null
          ? `${home.estimateLowCents !== null && home.estimateHighCents !== null ? `${money(home.estimateLowCents)} – ${money(home.estimateHighCents)} · ` : ''}${day(home.estimatedAt)}`
          : !home.address
            ? 'Add an address with Edit'
            : home.estimateError
              ? 'Not available'
              : 'Not fetched yet',
      problem: home.estimateError,
      tint: 'from-sky-500/15 to-sky-500/0 text-sky-600 dark:text-sky-300',
    },
    {
      source: 'county',
      label: 'County tax value',
      cents: home.countyValueCents,
      note:
        home.countyValueCents !== null
          ? `Assessed for ${home.countyYear}`
          : !home.address
            ? 'Add an address with Edit'
            : home.countyError
              ? 'Not available · checked again in 3 months'
              : 'Not fetched yet',
      problem: home.countyError,
      tint: 'from-amber-500/15 to-amber-500/0 text-amber-600 dark:text-amber-300',
    },
  ];

  const choose = (source: Source) =>
    start(async () => {
      setError(null);
      const result = await chooseHomeValue(home.accountId, source).catch(offline);
      if (!result.ok) return setError(result.error);
      router.refresh();
    });

  return (
    <div className="mt-3 rounded-2xl border border-line p-3 text-sm">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <span>
          <span className="text-muted">Home value </span>
          <Money cents={home.valueCents} className="font-semibold" />
        </span>
        <span>
          <span className="text-muted">Equity </span>
          <Money cents={home.equityCents} colored warn className="font-semibold" />
        </span>
      </div>
      {home.address && <p className="mt-0.5 text-xs text-muted">{home.address}</p>}

      <fieldset className="mt-3" disabled={pending}>
        <legend className="mb-1.5 text-xs font-medium text-muted">Count in net worth</legend>
        <div className="grid gap-2 sm:grid-cols-3">
          {options.map((o) => {
            const chosen = home.valueSource === o.source;
            const usedNow = home.source === o.source;
            return (
              <button
                key={o.source}
                type="button"
                aria-pressed={chosen}
                disabled={o.cents === null && !chosen}
                onClick={() => choose(o.source)}
                className={`relative rounded-xl border bg-gradient-to-br p-2.5 text-left transition disabled:cursor-not-allowed disabled:opacity-60 ${o.tint} ${
                  chosen ? 'border-current ring-1 ring-current' : 'border-line hover:border-current/50'
                }`}
              >
                <span className="flex items-center justify-between text-xs font-semibold">
                  {o.label}
                  {chosen && <Check className="size-3.5" aria-hidden />}
                </span>
                <span className="num mt-0.5 block text-base font-semibold text-ink">{o.cents !== null ? money(o.cents) : '—'}</span>
                <span className="block text-[11px] text-muted">{o.note}</span>
                {o.problem && <span className="mt-0.5 block text-[11px] text-warn">{o.problem}</span>}
                {chosen && !usedNow && home.source && <span className="mt-0.5 block text-[11px] text-warn">Missing, so another value is used for now</span>}
              </button>
            );
          })}
        </div>
      </fieldset>

      <div className="mt-2 flex flex-wrap items-center justify-between gap-2 rounded-xl bg-gradient-to-r from-emerald-500/10 to-transparent p-2.5">
        <span>
          <span className="text-xs font-semibold text-emerald-700 dark:text-emerald-300">Rent estimate </span>
          {home.rentCents !== null ? (
            <>
              <span className="num font-semibold">{money(home.rentCents)}</span>
              <span className="text-muted"> / month</span>
              {home.rentLowCents !== null && home.rentHighCents !== null && (
                <span className="text-xs text-muted">
                  {' '}
                  · {money(home.rentLowCents)} – {money(home.rentHighCents)}
                </span>
              )}
            </>
          ) : (
            <span className="text-muted">{!home.address ? 'Add an address with Edit' : home.rentError ? 'Not available' : 'Not fetched yet'}</span>
          )}
          {home.rentError && <span className="block text-[11px] text-warn">{home.rentError}</span>}
        </span>
      </div>

      {error && <p className="mt-2 text-xs text-neg">{error}</p>}
      {home.address && rentcastOn && (
        <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
          <HomeValueRefresh homeAccountId={home.accountId} />
          <span className="text-[11px] text-muted">
            RentCast: {usage.used} of {usage.limit} requests used (last 31 days)
          </span>
        </div>
      )}
    </div>
  );
}
