'use client';

import { Search, X } from 'lucide-react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useEffect, useState } from 'react';
import type { CategoryFilterOptions } from '@/lib/categories';
import { shortDate } from '@/lib/format';
import { type DateRange, presetRange, RANGE_PRESETS, type RangePreset } from '@/lib/periods';

const VIEWS = [
  { key: '', label: 'All' },
  { key: 'review', label: 'To review' },
  { key: 'income', label: 'Money in' },
  { key: 'expense', label: 'Money out' },
  { key: 'recurring', label: 'Recurring' },
  { key: 'fixed', label: 'Fixed costs' },
  { key: 'business', label: 'Business' },
  { key: 'rental', label: 'Business investment' },
  { key: 'card_benefit', label: 'Card benefits' },
];

const dayLabel = (iso: string, today: string) =>
  iso.slice(0, 4) === today.slice(0, 4) ? shortDate(iso) : `${shortDate(iso)}, ${iso.slice(0, 4)}`;

function rangeLabel(range: DateRange, today: string): string {
  const name = RANGE_PRESETS.find((p) => p.key === range.preset)?.label;
  const from = range.from && dayLabel(range.from, today);
  const to = range.to && dayLabel(range.to, today);
  const span = from && to ? (from === to ? from : `${from} – ${to}`) : from ? `From ${from}` : `Up to ${to}`;
  return name ? `${name} · ${span}` : span;
}

const dateInput =
  'min-w-0 rounded-xl border border-line bg-surface px-3 py-2 text-base outline-none focus:border-accent sm:text-sm';

export function TransactionFilters({
  accounts,
  categoryOptions,
  categoryId,
  today,
  range,
}: {
  accounts: { id: number; name: string }[];
  categoryOptions: CategoryFilterOptions;
  /** The category being filtered on, if the page applied one. */
  categoryId: number | undefined;
  today: string;
  range: DateRange | null;
}) {
  const router = useRouter();
  const path = usePathname();
  const params = useSearchParams();
  const [q, setQ] = useState(params.get('q') ?? '');
  const view = params.get('view') ?? '';

  const update = (changes: Record<string, string>) => {
    const next = new URLSearchParams(params);
    for (const [key, value] of Object.entries(changes)) {
      if (value) next.set(key, value);
      else next.delete(key);
    }
    next.delete('limit');
    router.replace(`${path}?${next.toString()}`, { scroll: false });
  };
  const set = (key: string, value: string) => update({ [key]: value });

  const choosePeriod = (value: string) => {
    if (value === 'custom') {
      // Start the custom range from whatever is showing now, or the last 7 days.
      const start = range?.from || range?.to ? range : presetRange('last-7', today);
      update({ period: '', from: start?.from ?? '', to: start?.to ?? '' });
    } else {
      update({ period: value, from: '', to: '' });
    }
  };
  const setDay = (key: 'from' | 'to', value: string) => update({ period: '', [key]: value });
  const preset: RangePreset | 'custom' | '' = range?.preset ?? '';

  useEffect(() => {
    const id = setTimeout(() => {
      if ((params.get('q') ?? '') !== q) set('q', q.trim());
    }, 300);
    return () => clearTimeout(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q]);

  return (
    <div className="mb-4 space-y-3">
      <div className="flex gap-2">
        <label className="relative flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted" aria-hidden />
          <input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Search merchants and notes"
            aria-label="Search"
            className="w-full rounded-xl border border-line bg-surface py-2.5 pl-9 pr-3 text-base outline-none focus:border-accent sm:text-sm"
          />
        </label>
        <select
          aria-label="Account"
          value={params.get('account') ?? ''}
          onChange={(e) => set('account', e.target.value)}
          className="max-w-[40%] rounded-xl border border-line bg-surface px-3 text-sm"
        >
          <option value="">All accounts</option>
          {accounts.map((a) => (
            <option key={a.id} value={a.id}>
              {a.name}
            </option>
          ))}
        </select>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <select
          aria-label="Category"
          value={categoryId ?? ''}
          onChange={(e) => set('category', e.target.value)}
          className="w-full rounded-xl border border-line bg-surface px-3 py-2 text-base sm:w-auto sm:text-sm"
        >
          <option value="">All categories</option>
          {categoryOptions.top.map((c) => (
            <option key={c.id} value={c.id}>
              {c.label}
            </option>
          ))}
          {categoryOptions.groups.map((g) => (
            <optgroup key={g.id} label={g.name}>
              {g.options.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.label}
                </option>
              ))}
            </optgroup>
          ))}
        </select>
        <select
          aria-label="Time period"
          value={preset}
          onChange={(e) => choosePeriod(e.target.value)}
          className="w-full rounded-xl border border-line bg-surface px-3 py-2 text-base sm:w-auto sm:text-sm"
        >
          <option value="">Any time</option>
          {RANGE_PRESETS.map((p) => (
            <option key={p.key} value={p.key}>
              {p.label}
            </option>
          ))}
          <option value="custom">Custom range…</option>
        </select>
        {preset === 'custom' && (
          <div className="grid w-full grid-cols-2 gap-2 sm:flex sm:w-auto sm:items-center">
            <label className="flex flex-col text-xs text-muted sm:flex-row sm:items-center sm:gap-2">
              From
              <input
                type="date"
                value={range?.from ?? ''}
                max={range?.to || today}
                onChange={(e) => setDay('from', e.target.value)}
                className={dateInput}
              />
            </label>
            <label className="flex flex-col text-xs text-muted sm:flex-row sm:items-center sm:gap-2">
              To
              <input
                type="date"
                value={range?.to ?? ''}
                min={range?.from || undefined}
                onChange={(e) => setDay('to', e.target.value)}
                className={dateInput}
              />
            </label>
          </div>
        )}
        {range && (
          <span className="inline-flex items-center gap-1 rounded-full bg-accent-soft py-1 pl-3 pr-1 text-sm font-medium text-accent">
            {rangeLabel(range, today)}
            <button
              type="button"
              onClick={() => update({ period: '', from: '', to: '' })}
              aria-label="Clear time period"
              className="rounded-full p-1 hover:bg-accent/10"
            >
              <X className="size-4" aria-hidden />
            </button>
          </span>
        )}
      </div>
      <div className="-mx-4 flex gap-2 overflow-x-auto px-4 pb-1 sm:mx-0 sm:flex-wrap sm:px-0">
        {VIEWS.map((v) => (
          <button
            key={v.key}
            type="button"
            aria-pressed={view === v.key}
            onClick={() => set('view', v.key)}
            className="shrink-0 rounded-full border border-line bg-surface px-3 py-1.5 text-sm font-medium text-muted aria-pressed:border-accent aria-pressed:bg-accent-soft aria-pressed:text-accent"
          >
            {v.label}
          </button>
        ))}
      </div>
    </div>
  );
}
