'use client';

import { offline } from '@/lib/friendly-error';
import { useRouter } from 'next/navigation';
import { useEffect, useState, useTransition } from 'react';
import { categorize } from '@/app/actions';
import { longDate, money } from '@/lib/format';
import { skippedNote } from '@/lib/review';
import { prunedSkips, REVIEW_SKIPS_KEY, SKIP_RETURNS_NOTE, skippedToday, withSkip } from '@/lib/review-skips';
import type { CategoryRow, TransactionRow } from '@/server/data';
import { ruleTextFor } from '@/server/rule-text';
import { CategoryPicker } from './CategoryPicker';
import { ApplyTo } from './TransactionSheet';
import { buttonClass } from './ui';

/** One transaction at a time, big and simple: tap a category and the next one appears. */
export function ReviewQueue({
  rows,
  categories,
  total,
  suggestions = {},
  today,
}: {
  rows: TransactionRow[];
  categories: CategoryRow[];
  total: number;
  /** A suggested category per transaction id (`reviewSuggestions`). */
  suggestions?: Record<number, number>;
  /** The household's day (YYYY-MM-DD): a skip is remembered on this device until it ends. */
  today: string;
}) {
  const router = useRouter();
  const [skipped, setSkipped] = useState<number[]>([]);
  // Skips live in this device's storage, read after the first paint (the server can't see them).
  const [loaded, setLoaded] = useState(false);
  const rowIds = rows.map((r) => r.id).join(',');
  useEffect(() => {
    const raw = readSkips();
    setSkipped(skippedToday(raw, today));
    // Older days, and skipped ones that got a category somewhere else, needn't be kept.
    writeSkips(prunedSkips(raw, today, rowIds ? rowIds.split(',').map(Number) : []));
    setLoaded(true);
  }, [today, rowIds]);
  const [remember, setRemember] = useState<boolean | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const queue = rows.filter((r) => !skipped.includes(r.id));
  const current = queue[0];
  // Skipped ones still have no category, so they still count in the badge: say so (QA 2026-12-17 #25).
  const waitingSkipped = rows.filter((r) => skipped.includes(r.id)).length;

  if (!loaded) return <div className="card min-h-64" aria-busy="true" />;

  if (!current) {
    const done = skippedNote(waitingSkipped);
    return (
      <div className="card p-8 text-center">
        <p className="text-4xl" aria-hidden>{waitingSkipped > 0 ? '⏸️' : '🎉'}</p>
        <p className="mt-2 text-lg font-semibold">{done.title}</p>
        <p className="text-sm text-muted">{done.body}</p>
        {waitingSkipped > 0 && <p className="mt-1 text-sm text-muted">{SKIP_RETURNS_NOTE}</p>}
        {waitingSkipped > 0 && (
          <button
            type="button"
            className={`${buttonClass.secondary} mt-4 min-h-11`}
            onClick={() => {
              writeSkips(null);
              setSkipped([]);
            }}
          >
            Review skipped
          </button>
        )}
      </div>
    );
  }
  const merchant = ruleTextFor(current);
  // A merchant rule is permanent, so it's never made by default, here or on the transaction sheet
  // (QA 2026-12-17 #17). Once someone picks "All from …" it stays picked for the next items.
  const rememberThis = remember ?? false;
  const left = total - (rows.length - queue.length);

  return (
    // overflow-clip, not overflow-hidden, so the action bar below can stick to the screen.
    <div className="card overflow-clip">
      <div className="border-b border-line bg-surface-2 p-5 text-center sm:p-6">
        <p className="text-xs font-medium uppercase tracking-wide text-muted">{left > 0 ? `${left} left` : ''}</p>
        <p className={`num mt-2 text-3xl font-bold ${current.amountCents > 0 ? 'text-pos' : ''}`}>
          {current.amountCents > 0 ? '+' : ''}
          {money(current.amountCents)}
        </p>
        <p className="mt-1 text-lg font-semibold">{current.merchant ?? current.name}</p>
        <p className="text-sm text-muted">
          {longDate(current.date)} · {current.accountName}
        </p>
        {current.merchant && <p className="mt-1 text-xs text-muted">{current.name}</p>}
      </div>
      <div className="p-5 sm:p-6">
        <ApplyTo merchant={merchant} remember={rememberThis} onChange={setRemember} disabled={pending} />
        <CategoryPicker
          key={current.id}
          categories={categories}
          selectedId={null}
          suggestedId={suggestions[current.id] ?? null}
          amountCents={current.amountCents}
          disabled={pending}
          onPick={(categoryId) =>
            start(async () => {
              const result = await categorize(current.id, categoryId, rememberThis).catch(offline);
              setRemember(null);
              if (!result.ok) return setNote(result.error);
              setNote(result.data.alsoUpdated > 0 ? `Also filed ${result.data.alsoUpdated} more from ${merchant}.` : null);
              router.refresh();
            })
          }
        />
      </div>
      {/* Stays on screen above the phone's tab bar, so Skip never hides below 60 chips. */}
      <div
        className="sticky bottom-[calc(4.5rem+env(safe-area-inset-bottom))] z-10 flex items-center justify-between gap-3 border-t border-line bg-surface/95 px-5 py-2 backdrop-blur md:bottom-0"
        data-testid="review-actions"
      >
        <span className="min-w-0 text-sm" role="status">
          {note ? <span className="text-accent">{note}</span> : <span className="text-xs text-muted">{SKIP_RETURNS_NOTE}</span>}
        </span>
        <button
          type="button"
          className={`${buttonClass.secondary} min-h-11 shrink-0`}
          disabled={pending}
          onClick={() => {
            setNote(null);
            writeSkips(withSkip(readSkips(), today, current.id));
            setSkipped([...skipped, current.id]);
          }}
        >
          Skip for now
        </button>
      </div>
    </div>
  );
}

function readSkips(): string | null {
  try {
    return window.localStorage.getItem(REVIEW_SKIPS_KEY);
  } catch {
    return null;
  }
}

function writeSkips(value: string | null) {
  try {
    if (value === null) window.localStorage.removeItem(REVIEW_SKIPS_KEY);
    else window.localStorage.setItem(REVIEW_SKIPS_KEY, value);
  } catch {
    // Private mode or storage blocked: skips last until the page reloads, as before.
  }
}
