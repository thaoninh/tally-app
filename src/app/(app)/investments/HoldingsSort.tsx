'use client';

import { ArrowDownWideNarrow, ArrowUpNarrowWide } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import { saveHoldingsSort } from '@/app/actions';
import { HOLDING_SORT_KEYS, HOLDING_SORT_LABELS, type HoldingSort, type HoldingSortKey } from '@/lib/holding-groups';

/** Name sorts A→Z first; the numbers sort largest first. */
const firstDir = (key: HoldingSortKey): HoldingSort['dir'] => (key === 'name' ? 'asc' : 'desc');

/** Chooses how holdings are sorted. Saved for you, so it sticks on every device. */
export function HoldingsSort({ sort }: { sort: HoldingSort }) {
  const router = useRouter();
  const [current, setCurrent] = useState(sort);
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);

  const choose = (next: HoldingSort) => {
    setCurrent(next);
    setError(null);
    start(async () => {
      const result = await saveHoldingsSort(next);
      if (!result.ok) {
        setCurrent(sort);
        setError(result.error);
        return;
      }
      router.refresh();
    });
  };
  const ascending = current.dir === 'asc';
  const dirLabel = current.key === 'name' ? (ascending ? 'A to Z' : 'Z to A') : ascending ? 'Smallest first' : 'Largest first';

  return (
    <div className={`mb-2 flex flex-wrap items-center gap-2 text-sm ${pending ? 'opacity-60' : ''}`}>
      <label className="flex items-center gap-2">
        <span className="text-muted">Sort by</span>
        <select
          value={current.key}
          onChange={(e) => {
            const key = e.target.value as HoldingSortKey;
            choose({ key, dir: firstDir(key) });
          }}
          className="min-h-11 rounded-xl border border-line bg-surface px-3 text-base outline-none focus:border-accent sm:text-sm"
        >
          {HOLDING_SORT_KEYS.map((k) => (
            <option key={k} value={k}>
              {HOLDING_SORT_LABELS[k]}
            </option>
          ))}
        </select>
      </label>
      <button
        type="button"
        onClick={() => choose({ ...current, dir: ascending ? 'desc' : 'asc' })}
        className="flex min-h-11 items-center gap-1.5 rounded-xl border border-line bg-surface px-3 text-muted transition hover:text-ink"
        aria-label={`${dirLabel}. Tap to reverse.`}
        title="Reverse the order"
      >
        {ascending ? <ArrowUpNarrowWide className="size-4" aria-hidden /> : <ArrowDownWideNarrow className="size-4" aria-hidden />}
        {dirLabel}
      </button>
      {error && <span className="text-xs text-neg">{error}</span>}
    </div>
  );
}
