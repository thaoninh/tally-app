'use client';

import { Eye, EyeOff } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import { addWatchSymbol, removeWatchSymbol } from '@/app/actions';
import { useAction, useToast } from './Feedback';
import { buttonClass } from './ui';

/**
 * "Add to watchlist" / "Remove from watchlist" on a holding's page (polish 2026-12-18: the watchlist
 * was only reachable from Home's Investment watch). Uses the same actions as Home's watchlist; a
 * removal has Undo on its toast, as there. Only shown while Investment watch is on.
 */
export function WatchButton({ symbol, watching: initial }: { symbol: string; watching: boolean }) {
  const router = useRouter();
  const act = useAction();
  const toast = useToast();
  const [watching, setWatching] = useState(initial);
  const [pending, start] = useTransition();

  const add = () =>
    start(async () => {
      const done = await act(() => addWatchSymbol(symbol));
      if (!done.ok) return;
      setWatching(true);
      toast.success(`Watching ${symbol} on Home`);
      router.refresh();
    });

  const remove = () =>
    start(async () => {
      const done = await act(() => removeWatchSymbol(symbol));
      if (!done.ok) return;
      setWatching(false);
      router.refresh();
      toast.success(`Stopped watching ${symbol}`, { label: 'Undo', run: add });
    });

  return (
    <button
      type="button"
      disabled={pending}
      aria-pressed={watching}
      onClick={watching ? remove : add}
      className={`${buttonClass.secondary} min-h-11`}
      data-testid="watch-button"
    >
      {watching ? <EyeOff className="size-4" aria-hidden /> : <Eye className="size-4" aria-hidden />}
      {pending ? (watching ? 'Removing…' : 'Adding…') : watching ? 'Remove from watchlist' : 'Add to watchlist'}
    </button>
  );
}
