'use client';

import { Pencil, Receipt, X } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState, useTransition } from 'react';
import { categorize, removeManualEntry, saveTransaction, setFlags, transactionSplitDetail } from '@/app/actions';
import { longDate, money } from '@/lib/format';
import { addedByLine } from '@/lib/manual-entry';
import type { CategoryRow, TransactionRow } from '@/server/data';
import { rememberByDefault, ruleTextFor } from '@/server/rule-text';
import { CategoryPicker } from './CategoryPicker';
import { ConfirmDialog } from './ConfirmDialog';
import { EditManualEntry } from './ManualEntryForm';
import { useFeature } from './Features';
import { buttonClass, Pill } from './ui';

export function TransactionSheet({
  transaction,
  categories,
  onClose,
}: {
  transaction: TransactionRow;
  categories: CategoryRow[];
  onClose: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const router = useRouter();
  const [pending, start] = useTransition();
  const receipts = useFeature('receipts');
  const [remember, setRemember] = useState(
    transaction.categorizedBy !== 'user' && rememberByDefault(transaction),
  );
  const [notes, setNotes] = useState(transaction.notes ?? '');
  const [message, setMessage] = useState<string | null>(null);
  const [selected, setSelected] = useState(transaction.categoryId);
  const [recurring, setRecurring] = useState(transaction.recurring);
  const [fixedCost, setFixedCost] = useState(transaction.fixedCost);
  const [rememberFlags, setRememberFlags] = useState(rememberByDefault(transaction));
  const merchant = ruleTextFor(transaction);
  const [splits, setSplits] = useState<{ categoryId: number | null; amountCents: number }[] | null>(null);
  const isSplit = transaction.split || transaction.partOfCents !== undefined;
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [editing, setEditing] = useState(false);
  const manual = transaction.source === 'manual';

  useEffect(() => {
    const dialog = ref.current;
    if (dialog && !dialog.open) dialog.showModal();
  }, []);

  useEffect(() => {
    if (!isSplit) return;
    void transactionSplitDetail(transaction.id).then((r) => r.ok && setSplits(r.data));
  }, [isSplit, transaction.id]);

  const pick = (categoryId: number) => {
    setSelected(categoryId);
    // The database marks a Subscriptions charge recurring (migration 0047); show it right away.
    if (categories.find((c) => c.id === categoryId)?.name.toLowerCase() === 'subscriptions') setRecurring(true);
    start(async () => {
      const result = await categorize(transaction.id, categoryId, remember);
      if (!result.ok) return setMessage(result.error);
      const others = result.data.alsoUpdated;
      router.refresh();
      if (others > 0) {
        setMessage(`Done. ${others} other ${merchant} transaction${others === 1 ? '' : 's'} updated too.`);
        setTimeout(onClose, 1200);
      } else onClose();
    });
  };

  const changeFlags = (next: { recurring: boolean; fixedCost: boolean }) => {
    setRecurring(next.recurring);
    setFixedCost(next.fixedCost);
    start(async () => {
      const result = await setFlags(transaction.id, next, rememberFlags);
      if (!result.ok) return setMessage(result.error);
      router.refresh();
      const others = result.data.alsoUpdated;
      if (others > 0) setMessage(`${others} other ${merchant} transaction${others === 1 ? '' : 's'} updated too.`);
    });
  };

  const saveNotes = () => {
    if ((transaction.notes ?? '') === notes) return;
    start(async () => {
      await saveTransaction(transaction.id, { notes });
      router.refresh();
    });
  };

  const toggleExcluded = () =>
    start(async () => {
      await saveTransaction(transaction.id, { excluded: !transaction.excluded });
      router.refresh();
      onClose();
    });

  const remove = () =>
    start(async () => {
      const result = await removeManualEntry(transaction.id);
      setConfirmDelete(false);
      if (!result.ok) return setMessage(result.error);
      router.refresh();
      onClose();
    });

  return (
    <dialog
      ref={ref}
      onClose={onClose}
      onClick={(e) => e.target === ref.current && onClose()}
      aria-label="Transaction"
      className="sheet m-0 mt-auto max-h-[92dvh] w-full max-w-none overflow-hidden rounded-t-3xl bg-surface p-0 text-ink sm:m-auto sm:max-w-lg sm:rounded-3xl"
    >
      <div className="flex max-h-[92dvh] flex-col">
        <div className="flex items-start gap-3 border-b border-line p-5">
          <div className="min-w-0 flex-1">
            {/* The full name wraps instead of being cut off on phones (bug #25). */}
            <p className="break-words text-lg font-semibold">{transaction.merchant ?? transaction.name}</p>
            <p className="text-sm text-muted">
              {longDate(transaction.date)} · {transaction.accountName}
              {transaction.accountMask ? ` ••${transaction.accountMask}` : ''}
            </p>
            {transaction.merchant && transaction.merchant !== transaction.name && <p className="mt-1 break-all text-xs text-muted">{transaction.name}</p>}
            <div className="mt-2 flex flex-wrap gap-2">
              {transaction.source === 'report' && <Pill tone="accent">From report</Pill>}
              {transaction.source === 'statement' && <Pill tone="accent">From statement</Pill>}
              {manual && <Pill tone="accent">Added by hand</Pill>}
              {transaction.pending && <Pill tone="warn">Pending</Pill>}
              {recurring && <Pill>Recurring</Pill>}
              {fixedCost && <Pill>Fixed cost</Pill>}
              {transaction.excluded && <Pill>Left out of reports</Pill>}
              {isSplit && <Pill tone="accent">Split by receipt</Pill>}
            </div>
            {manual && (
              <p className="mt-2 text-xs text-muted" data-testid="added-by">
                {addedByLine(transaction.addedBy, transaction.createdAt)}
              </p>
            )}
          </div>
          <div className="shrink-0 text-right">
            <p className={`num text-xl font-bold ${transaction.amountCents > 0 ? 'text-pos' : ''}`}>
              {transaction.amountCents > 0 ? '+' : ''}
              {money(transaction.amountCents)}
            </p>
          </div>
          <button type="button" onClick={onClose} aria-label="Close" className="-mr-2 -mt-1 rounded-lg p-2 text-muted hover:bg-surface-2">
            <X className="size-5" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-5">
          <label className="mb-4 flex cursor-pointer items-center justify-between gap-3 rounded-xl bg-surface-2 px-4 py-3">
            <span className="text-sm">
              <span className="font-medium">Always use this for “{merchant}”</span>
              <span className="block text-xs text-muted">Also files past and future transactions from it.</span>
            </span>
            <input
              type="checkbox"
              checked={remember}
              onChange={(e) => setRemember(e.target.checked)}
              className="size-5 accent-[var(--accent)]"
            />
          </label>
          {transaction.amountCents < 0 && (
            <div className="mb-4 rounded-xl bg-surface-2 px-4 py-3">
              <label className="flex cursor-pointer items-center justify-between gap-3 py-1">
                <span className="text-sm">
                  <span className="font-medium">Recurring</span>
                  <span className="block text-xs text-muted">Repeats on a schedule, like a subscription or a bill.</span>
                </span>
                <input
                  type="checkbox"
                  checked={recurring}
                  disabled={pending}
                  onChange={(e) => changeFlags({ recurring: e.target.checked, fixedCost })}
                  className="size-5 accent-[var(--accent)]"
                />
              </label>
              <label className="flex cursor-pointer items-center justify-between gap-3 py-1">
                <span className="text-sm">
                  <span className="font-medium">Fixed cost</span>
                  <span className="block text-xs text-muted">About the same amount every time, like rent or insurance.</span>
                </span>
                <input
                  type="checkbox"
                  checked={fixedCost}
                  disabled={pending}
                  onChange={(e) => changeFlags({ recurring, fixedCost: e.target.checked })}
                  className="size-5 accent-[var(--accent)]"
                />
              </label>
              <label className="mt-1 flex cursor-pointer items-center gap-2 border-t border-line pt-2 text-xs text-muted">
                <input
                  type="checkbox"
                  checked={rememberFlags}
                  onChange={(e) => setRememberFlags(e.target.checked)}
                  className="size-4 accent-[var(--accent)]"
                />
                Apply to all “{merchant}” transactions, past and future
              </label>
            </div>
          )}
          {isSplit && (
            <div className="mb-4 rounded-xl bg-accent-soft px-4 py-3 text-sm">
              <p className="font-medium text-accent">Split by a receipt</p>
              <ul className="mt-1 space-y-0.5">
                {(splits ?? []).map((s, i) => {
                  const c = categories.find((x) => x.id === s.categoryId);
                  return (
                    <li key={i} className="flex justify-between gap-3">
                      <span className="truncate">{c ? `${c.emoji} ${c.name}` : 'No category'}</span>
                      <span className="num">{money(Math.abs(s.amountCents))}</span>
                    </li>
                  );
                })}
              </ul>
              <p className="mt-2 text-xs text-muted">Choosing one category below files the whole charge there and undoes the split.</p>
            </div>
          )}
          {receipts && transaction.amountCents < 0 && (
            <Link href={`/receipts?txn=${transaction.id}`} className={`${buttonClass.secondary} mb-4 min-h-11 w-full`}>
              <Receipt className="size-4" aria-hidden /> {isSplit ? 'Itemize again with a receipt' : 'Itemize with a receipt'}
            </Link>
          )}
          <CategoryPicker
            categories={categories}
            selectedId={selected}
            amountCents={transaction.amountCents}
            onPick={pick}
            disabled={pending}
          />
          <label className="mt-5 block">
            <span className="mb-1 block text-sm font-medium">Notes</span>
            <textarea
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              onBlur={saveNotes}
              rows={2}
              placeholder="Add a note"
              className="w-full rounded-xl border border-line bg-surface-2 px-3 py-2 text-base outline-none focus:border-accent sm:text-sm"
            />
          </label>
          {message && <p className="mt-3 text-sm text-accent" role="status">{message}</p>}
        </div>

        <div className="pb-safe-pad flex flex-wrap justify-between gap-2 border-t border-line p-4">
          <button type="button" onClick={toggleExcluded} disabled={pending} className={buttonClass.ghost}>
            {transaction.excluded ? 'Count in reports again' : 'Leave out of reports'}
          </button>
          {selected !== null && (
            <button
              type="button"
              disabled={pending}
              onClick={() =>
                start(async () => {
                  await categorize(transaction.id, null, false);
                  router.refresh();
                  onClose();
                })
              }
              className={buttonClass.ghost}
            >
              Clear category
            </button>
          )}
          {manual && (
            <span className="flex gap-2">
              <button type="button" disabled={pending} onClick={() => setEditing(true)} className={`${buttonClass.primary} min-h-11`}>
                <Pencil className="size-4" aria-hidden /> Edit
              </button>
              <button type="button" disabled={pending} onClick={() => setConfirmDelete(true)} className={`${buttonClass.dangerFilled} min-h-11`}>
                Delete
              </button>
            </span>
          )}
        </div>
        {editing && (
          <EditManualEntry
            entry={transaction}
            categories={categories}
            onClose={() => {
              setEditing(false);
              onClose();
            }}
          />
        )}
        <ConfirmDialog
          open={confirmDelete}
          title="Delete this transaction?"
          confirmLabel="Delete"
          danger
          busy={pending}
          onConfirm={remove}
          onCancel={() => setConfirmDelete(false)}
        >
          You added it by hand; it stops counting in Cash flow and Reports.
        </ConfirmDialog>
      </div>
    </dialog>
  );
}
