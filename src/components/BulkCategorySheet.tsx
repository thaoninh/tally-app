'use client';

import { offline } from '@/lib/friendly-error';
import { X } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState, useTransition } from 'react';
import { categorizeMany } from '@/app/actions';
import { money } from '@/lib/format';
import type { CategoryRow, TransactionRow } from '@/server/data';
import { CategoryPicker } from './CategoryPicker';
import { buttonClass } from './ui';

/** Picks one category for several selected transactions at once (bug #19). */
export function BulkCategorySheet({
  transactions,
  categories,
  onClose,
  onDone,
}: {
  transactions: TransactionRow[];
  categories: CategoryRow[];
  onClose: () => void;
  onDone: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const router = useRouter();
  const [pending, start] = useTransition();
  const [message, setMessage] = useState<string | null>(null);
  const ids = transactions.map((t) => t.id);
  const totalCents = transactions.reduce((sum, t) => sum + t.amountCents, 0);
  const shared = transactions.every((t) => t.categoryId === transactions[0]?.categoryId) ? (transactions[0]?.categoryId ?? null) : null;
  const count = `${transactions.length} transaction${transactions.length === 1 ? '' : 's'}`;

  useEffect(() => {
    const dialog = ref.current;
    if (dialog && !dialog.open) dialog.showModal();
  }, []);

  const apply = (categoryId: number | null) =>
    start(async () => {
      const result = await categorizeMany(ids, categoryId).catch(offline);
      if (!result.ok) return setMessage(result.error);
      router.refresh();
      onDone();
    });

  return (
    <dialog
      ref={ref}
      onClose={onClose}
      onClick={(e) => e.target === ref.current && onClose()}
      aria-label="Set category for selected transactions"
      className="sheet m-0 mt-auto max-h-[92dvh] w-full max-w-none overflow-hidden rounded-t-3xl bg-surface p-0 text-ink sm:m-auto sm:max-w-lg sm:rounded-3xl"
    >
      <div className="flex max-h-[92dvh] flex-col">
        <div className="flex items-start gap-3 border-b border-line p-5">
          <div className="min-w-0 flex-1">
            <p className="text-lg font-semibold">Set category for {count}</p>
            <p className="text-sm text-muted">
              Total <span className={`num ${totalCents > 0 ? 'text-pos' : ''}`}>{totalCents > 0 ? '+' : ''}{money(totalCents)}</span>
            </p>
          </div>
          <button type="button" onClick={onClose} aria-label="Close" className="-mr-2 -mt-1 rounded-lg p-2 text-muted hover:bg-surface-2">
            <X className="size-5" />
          </button>
        </div>
        <div className="flex-1 overflow-y-auto p-5">
          <p className="mb-4 rounded-xl bg-surface-2 px-4 py-3 text-xs text-muted">
            Files only the selected transactions; no rule is saved for their merchants. A charge split by a receipt goes back to one category.
          </p>
          {message && <p className="mb-3 text-sm text-neg" role="alert">{message}</p>}
          <CategoryPicker
            categories={categories}
            selectedId={shared}
            amountCents={totalCents}
            mixed={transactions.some((t) => t.amountCents > 0) && transactions.some((t) => t.amountCents < 0)}
            onPick={apply}
            disabled={pending}
          />
        </div>
        <div className="pb-safe-pad flex justify-end gap-2 border-t border-line p-4">
          <button type="button" disabled={pending} onClick={() => apply(null)} className={buttonClass.ghost}>
            Clear category
          </button>
        </div>
      </div>
    </dialog>
  );
}
