'use client';

import { Search, X } from 'lucide-react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useEffect, useRef, useState, useTransition } from 'react';
import { pickerLabels, type NamedAccount } from '@/lib/account-names';
import type { CategoryFilterOptions } from '@/lib/categories';
import { shortDate } from '@/lib/format';
import { type DateRange, presetRange, RANGE_PRESETS, type RangePreset } from '@/lib/periods';
import { clearFilters, hasFilters, parseSort, SEARCH_DELAY_MS, searchToApply, SORTS, syncedSearch, VIEWS } from '@/lib/transaction-views';
import { ScrollRow } from './ui';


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
  /** Shown accounts; each is labelled with its bank and last 4 so same-named cards differ. */
  accounts: NamedAccount[];
  categoryOptions: CategoryFilterOptions;
  /** The category being filtered on, if the page applied one. */
  categoryId: number | undefined;
  today: string;
  range: DateRange | null;
}) {
  const router = useRouter();
  const path = usePathname();
  const params = useSearchParams();
  // The address as it is now, for a search applied after a pause (other filters may have changed).
  const latest = useRef(params);
  useEffect(() => {
    latest.current = params;
  }, [params]);
  const urlQ = params.get('q') ?? '';
  const [q, setQ] = useState(urlQ);
  // Searches this box sent that the address may still echo back (replies can arrive late).
  const sent = useRef<string[]>([urlQ]);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const [pending, startTransition] = useTransition();
  const view = params.get('view') ?? '';
  const sort = parseSort(params.get('sort'));
  const labels = pickerLabels(accounts);
  const accountParam = params.get('account') ?? '';
  // An account id that isn't one of the shown accounts (hidden, removed, or a typo): the list is
  // empty, so say why instead of reading "All accounts" (QA finding 9).
  const unknownAccount = accountParam !== '' && !accounts.some((a) => String(a.id) === accountParam);

  const go = (next: URLSearchParams) => {
    const query = next.toString();
    startTransition(() => router.replace(query ? `${path}?${query}` : path, { scroll: false }));
  };
  const update = (changes: Record<string, string>) => {
    const next = new URLSearchParams(latest.current);
    for (const [key, value] of Object.entries(changes)) {
      if (value) next.set(key, value);
      else next.delete(key);
    }
    next.delete('limit');
    go(next);
  };
  const set = (key: string, value: string) => update({ [key]: value });

  /** Shows the list for what's typed now (also on Enter, without waiting for the pause). */
  const applySearch = (typed: string) => {
    clearTimeout(timer.current);
    const next = searchToApply(typed, latest.current.get('q') ?? '');
    if (next === null) return;
    sent.current = [...sent.current.slice(-4), next];
    set('q', next);
  };

  // The list follows the box as you type (QA 2026-12-18 B7), a moment after typing pauses.
  const type = (typed: string) => {
    setQ(typed);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => applySearch(typed), SEARCH_DELAY_MS);
  };
  useEffect(() => () => clearTimeout(timer.current), []);

  // The address's search changed: from elsewhere (Clear, Back, a link) the box shows it; an echo
  // of what this box sent never overwrites newer typing.
  useEffect(() => {
    const next = syncedSearch(urlQ, q, sent.current);
    if (next === null) {
      if (urlQ === sent.current.at(-1)) sent.current = [urlQ];
      return;
    }
    clearTimeout(timer.current);
    sent.current = [next];
    setQ(next);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [urlQ]);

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
  const filtered = hasFilters(params) || q.trim() !== '';
  const clearAll = () => {
    clearTimeout(timer.current);
    sent.current = [''];
    setQ('');
    go(clearFilters(params));
  };

  return (
    <div className="mb-4 space-y-3">
      <div className="flex flex-col gap-2 sm:flex-row">
        <form
          role="search"
          className="relative min-w-0 flex-1"
          onSubmit={(e) => {
            e.preventDefault();
            applySearch(q);
          }}
        >
          <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted" aria-hidden />
          <input
            value={q}
            onChange={(e) => type(e.target.value)}
            placeholder="Search name or note"
            aria-label="Search"
            enterKeyHint="search"
            className="w-full rounded-xl border border-line bg-surface py-2.5 pl-9 pr-11 text-base outline-none focus:border-accent sm:text-sm"
          />
          {q && (
            <button
              type="button"
              onClick={() => {
                setQ('');
                applySearch('');
              }}
              aria-label="Clear search"
              title="Clear search"
              className="absolute right-0 top-1/2 flex size-11 -translate-y-1/2 items-center justify-center rounded-xl text-muted hover:text-ink"
            >
              <X className="size-4" aria-hidden />
            </button>
          )}
        </form>
        <select
          aria-label="Account"
          value={accountParam}
          onChange={(e) => set('account', e.target.value)}
          className="min-h-11 w-full rounded-xl border border-line bg-surface px-3 text-base sm:w-auto sm:max-w-[40%] sm:text-sm"
        >
          <option value="">All accounts</option>
          {unknownAccount && <option value={accountParam}>Unknown account</option>}
          {accounts.map((a) => (
            <option key={a.id} value={a.id}>
              {labels.get(a.id)}
            </option>
          ))}
        </select>
      </div>
      {unknownAccount && (
        <p className="flex flex-wrap items-center gap-x-3 rounded-xl bg-warn-soft px-3 py-2 text-sm text-warn" data-testid="unknown-account">
          This link filters on an account that isn’t shown (hidden or removed), so nothing matches.
          <button type="button" onClick={() => set('account', '')} className="min-h-11 font-semibold underline">
            Clear filter
          </button>
        </p>
      )}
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
          className="min-w-0 flex-1 rounded-xl border border-line bg-surface px-3 py-2 text-base sm:w-auto sm:flex-none sm:text-sm"
        >
          <option value="">Any time</option>
          {RANGE_PRESETS.map((p) => (
            <option key={p.key} value={p.key}>
              {p.label}
            </option>
          ))}
          <option value="custom">Custom range…</option>
        </select>
        <select
          aria-label="Sort"
          value={sort}
          onChange={(e) => set('sort', e.target.value === 'newest' ? '' : e.target.value)}
          className="min-w-0 flex-1 rounded-xl border border-line bg-surface px-3 py-2 text-base sm:w-auto sm:flex-none sm:text-sm"
        >
          {SORTS.map((o) => (
            <option key={o.key} value={o.key}>
              {o.label}
            </option>
          ))}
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
      {/* Scrolls sideways on a phone, its edge faded and a › button on it while more pills are off screen
          (QA 2026-12-18: the fade alone was missed); both go at the end. Wraps from sm up. */}
      <ScrollRow label="Views" arrow arrowClassName="-right-4 sm:right-0" className="-mx-4 flex gap-2 px-4 pb-1 sm:mx-0 sm:flex-wrap sm:px-0">
        {VIEWS.map((v) => (
          <button
            key={v.key}
            type="button"
            aria-pressed={view === v.key}
            onClick={() => set('view', v.key)}
            className="min-h-11 shrink-0 rounded-full border border-line bg-surface px-3 py-1.5 text-sm font-medium text-muted aria-pressed:border-accent aria-pressed:bg-accent-soft aria-pressed:text-accent"
          >
            {v.label}
          </button>
        ))}
      </ScrollRow>
      {(filtered || pending) && (
        <div className="flex min-h-11 items-center justify-between gap-3 text-sm">
          <span className="text-muted" aria-live="polite">
            {pending ? 'Updating the list…' : ''}
          </span>
          {filtered && (
            <button type="button" onClick={clearAll} className="min-h-11 font-medium text-accent">
              Clear filters
            </button>
          )}
        </div>
      )}
    </div>
  );
}
