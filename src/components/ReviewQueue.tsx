'use client';

import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import { categorize } from '@/app/actions';
import { longDate, money } from '@/lib/format';
import type { CategoryRow, TransactionRow } from '@/server/data';
import { rememberByDefault, ruleTextFor } from '@/server/rule-text';
import { CategoryPicker } from './CategoryPicker';
import { buttonClass } from './ui';

/** One transaction at a time, big and simple: tap a category and the next one appears. */
export function ReviewQueue({ rows, categories, total }: { rows: TransactionRow[]; categories: CategoryRow[]; total: number }) {
  const router = useRouter();
  const [skipped, setSkipped] = useState<number[]>([]);
  const [remember, setRemember] = useState<boolean | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const queue = rows.filter((r) => !skipped.includes(r.id));
  const current = queue[0];

  if (!current) {
    return (
      <div className="card p-8 text-center">
        <p className="text-4xl" aria-hidden>🎉</p>
        <p className="mt-2 text-lg font-semibold">All caught up</p>
        <p className="text-sm text-muted">{skipped.length > 0 ? `You skipped ${skipped.length}. They stay in the queue.` : 'Every transaction has a category.'}</p>
      </div>
    );
  }
  const merchant = ruleTextFor(current);
  const rememberThis = remember ?? rememberByDefault(current);

  return (
    <div className="card overflow-hidden">
      <div className="border-b border-line bg-surface-2 p-5 text-center sm:p-6">
        <p className="text-xs font-medium uppercase tracking-wide text-muted">
          {total - (rows.length - queue.length) > 0 ? `${total - (rows.length - queue.length)} left` : ''}
        </p>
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
        <label className="mb-4 flex cursor-pointer items-center justify-between gap-3 rounded-xl bg-surface-2 px-4 py-3 text-sm">
          <span className="font-medium">Always use this for “{merchant}”</span>
          <input type="checkbox" checked={rememberThis} onChange={(e) => setRemember(e.target.checked)} className="size-5 accent-[var(--accent)]" />
        </label>
        <CategoryPicker
          key={current.id}
          categories={categories}
          selectedId={null}
          amountCents={current.amountCents}
          disabled={pending}
          onPick={(categoryId) =>
            start(async () => {
              const result = await categorize(current.id, categoryId, rememberThis);
              setRemember(null);
              if (!result.ok) return setNote(result.error);
              setNote(
                result.data.alsoUpdated > 0
                  ? `Also filed ${result.data.alsoUpdated} more from ${merchant}.`
                  : null,
              );
              router.refresh();
            })
          }
        />
        <div className="mt-5 flex items-center justify-between gap-3">
          <span className="text-sm text-accent" role="status">{note}</span>
          <button type="button" className={buttonClass.ghost} onClick={() => setSkipped([...skipped, current.id])}>
            Skip for now
          </button>
        </div>
      </div>
    </div>
  );
}
