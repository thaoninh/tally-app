'use client';

import { offline } from '@/lib/friendly-error';
import { Loader2, Search } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useEffect, useState, useTransition } from 'react';
import { cardLookupStatus, decideCardUpdate, lookUpCard } from '@/app/actions';
import { buttonClass } from '@/components/ui';

type State = { status: 'none' | 'running' | 'done' } | { status: 'failed'; error: string };
const POLL_MS = 5_000;

/**
 * "Look up this card" (a new card, by name) or "Check for changes" (a card Tally knows): Gemini
 * searches the web in the background, and the page refreshes when it's done to show what it found.
 */
export function CardLookup({
  cardKey,
  accountId,
  defaultName,
  topic,
  initial,
  geminiReady,
}: {
  cardKey?: string;
  accountId?: number;
  defaultName?: string;
  topic: string;
  initial: State;
  geminiReady: boolean;
}) {
  const router = useRouter();
  const [state, setState] = useState<State>(initial);
  const [name, setName] = useState(defaultName ?? '');
  const [pending, start] = useTransition();
  const running = state.status === 'running';

  useEffect(() => {
    if (!running) return;
    const timer = setInterval(async () => {
      const result = await cardLookupStatus(topic).catch(() => null);
      if (result?.ok && result.data.status !== 'running') {
        setState(result.data);
        router.refresh();
      }
    }, POLL_MS);
    return () => clearInterval(timer);
  }, [running, topic, router]);

  if (!geminiReady) {
    return <p className="text-xs text-muted">Looking cards up needs Gemini (GEMINI_API_KEY). You can still edit a card’s benefits by hand.</p>;
  }
  const go = () =>
    start(async () => {
      const result = await lookUpCard({ key: cardKey ?? null, accountId: accountId ?? null, name: cardKey ? null : name }).catch(offline);
      setState(result.ok ? result.data.state : { status: 'failed', error: result.error });
    });
  return (
    <div className="space-y-2" data-testid="card-lookup">
      {!cardKey && (
        <label className="block text-xs text-muted">
          The card’s full name
          <input
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="e.g. Chase Freedom Unlimited"
            maxLength={80}
            className="mt-1 block min-h-11 w-full rounded-lg border border-line bg-surface px-3 text-sm text-ink"
          />
        </label>
      )}
      <button type="button" onClick={go} disabled={pending || running || (!cardKey && name.trim().length < 2)} className={buttonClass.secondary}>
        {running || pending ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Search className="size-4" aria-hidden />}
        {running ? 'Looking it up…' : cardKey ? 'Check for changes' : 'Look up this card'}
      </button>
      {running && <p className="text-xs text-muted">Gemini is searching the web. This can take a minute; you’ll get a notification when it’s done.</p>}
      {state.status === 'failed' && <p className="text-xs text-neg">{state.error}</p>}
      {state.status === 'done' && cardKey && <p className="text-xs text-muted">Checked. Anything that changed is waiting under “Benefit updates to review”.</p>}
    </div>
  );
}

/** Apply or Dismiss what a lookup found. */
export function CardUpdateDecision({ id, isNew }: { id: number; isNew: boolean }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const decide = (apply: boolean) =>
    start(async () => {
      setError(null);
      const result = await decideCardUpdate(id, apply).catch(offline);
      if (!result.ok) setError(result.error);
      else router.push('/accounts/cards');
    });
  return (
    <div className="flex flex-wrap items-center gap-2">
      <button type="button" disabled={pending} onClick={() => decide(true)} className={buttonClass.primary}>
        {isNew ? 'Add this card' : 'Apply changes'}
      </button>
      <button type="button" disabled={pending} onClick={() => decide(false)} className={buttonClass.secondary}>
        Dismiss
      </button>
      {error && <p className="w-full text-xs text-neg">{error}</p>}
    </div>
  );
}
