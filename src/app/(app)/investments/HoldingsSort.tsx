'use client';

import { offline } from '@/lib/friendly-error';
import { ArrowDown, ArrowUp } from 'lucide-react';
import { createContext, useContext, useState, useTransition, type ReactNode } from 'react';
import { saveHoldingsSort } from '@/app/actions';
import {
  HOLDING_SORT_KEYS,
  HOLDING_SORT_LABELS,
  holdingSortSaved,
  holdingSortState,
  sortCaption,
  tapHoldingSort,
  type HoldingSort,
  type HoldingSortKey,
} from '@/lib/holding-groups';

type SortApi = { sort: HoldingSort; choose: (key: HoldingSortKey) => void; pending: boolean; error: string | null };

const SortContext = createContext<SortApi | null>(null);

/**
 * Holds the holdings sort for the buttons and every list under it, so tapping a sort re-orders the list
 * right away, in the browser (`tapHoldingSort`). The choice is saved for you in the background, so it
 * sticks on every device; no page refresh is needed. A failed save puts the last saved sort back.
 */
export function HoldingsSortProvider({ sort, children }: { sort: HoldingSort; children: ReactNode }) {
  const [state, setState] = useState(() => holdingSortState(sort));
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);

  const choose = (key: HoldingSortKey) => {
    const next = tapHoldingSort(state, key);
    const attempted = next.shown;
    setState(next);
    setError(null);
    start(async () => {
      const result = await saveHoldingsSort(attempted).catch(offline);
      setState((s) => holdingSortSaved(s, attempted, result.ok));
      if (!result.ok) setError(result.error);
    });
  };

  return <SortContext.Provider value={{ sort: state.shown, choose, pending, error }}>{children}</SortContext.Provider>;
}

/** The sort the lists use: the one on screen inside `HoldingsSortProvider`, else the one passed in. */
export function useHoldingsSort(fallback: HoldingSort): HoldingSort {
  return useContext(SortContext)?.sort ?? fallback;
}

/**
 * Chooses how holdings are sorted: one button per sort, the chosen one pressed with its direction;
 * tapping it again reverses. Goes inside `HoldingsSortProvider`, with the list it sorts.
 */
export function HoldingsSort({ view }: { view: 'account' | 'ticker' | 'single' }) {
  const api = useContext(SortContext);
  if (!api) throw new Error('HoldingsSort goes inside HoldingsSortProvider');
  const { sort: current, choose, pending, error } = api;

  return (
    <div className="mb-2">
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <span className="text-muted" id="holdings-sort-label">
          Sort by
        </span>
        <div role="group" aria-labelledby="holdings-sort-label" aria-busy={pending} className="inline-flex flex-wrap rounded-xl bg-surface-2 p-1">
          {HOLDING_SORT_KEYS.map((k) => {
            const on = current.key === k;
            const Arrow = current.dir === 'asc' ? ArrowUp : ArrowDown;
            return (
              <button
                key={k}
                type="button"
                aria-pressed={on}
                title={on ? 'Tap again to reverse' : undefined}
                onClick={() => choose(k)}
                className={`flex min-h-11 items-center gap-1 rounded-lg px-3 font-medium transition ${on ? 'bg-surface text-ink shadow-sm' : 'text-muted hover:text-ink'}`}
              >
                {HOLDING_SORT_LABELS[k]}
                {on && <Arrow className="size-3.5" aria-hidden />}
              </button>
            );
          })}
        </div>
      </div>
      <p className="mt-1 text-xs text-muted" aria-live="polite" data-testid="holdings-sort-caption">
        {sortCaption(current, view)}
      </p>
      {error && <p className="text-xs text-neg">{error}</p>}
    </div>
  );
}
