'use client';

import { NETWORK_ERROR } from '@/lib/friendly-error';
import { Pencil, Receipt, X } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState, useTransition } from 'react';
import { categorize, removeManualEntry, saveTransaction, setFlags, transactionSplitDetail } from '@/app/actions';
import { longDate, money } from '@/lib/format';
import { addedByLine } from '@/lib/manual-entry';
import type { CategoryRow, TransactionRow } from '@/server/data';
import { ruleTextFor } from '@/server/rule-text';
import { CategoryPicker } from './CategoryPicker';
import { ConfirmDialog } from './ConfirmDialog';
import { EditManualEntry } from './ManualEntryForm';
import { useFeature } from './Features';
import { buttonClass, Pill } from './ui';

/** The sheet's "Saved" line: a fixed two-line height that never grows or shrinks the list above it. */
export const SHEET_STATUS_CLASS = 'line-clamp-2 h-12 shrink-0 overflow-hidden px-5 pt-2 text-sm leading-5';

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
  /** Runs a change and shows its failure in the sheet (a toast would sit under this modal sheet). */
  const act = async <T,>(work: () => Promise<{ ok: true; data: T } | { ok: false; error: string }>): Promise<{ ok: true; data: T } | { ok: false; error: string }> => {
    const result = await work().catch(() => ({ ok: false as const, error: NETWORK_ERROR }));
    if (!result.ok) setMessage(result.error);
    return result;
  };
  const receipts = useFeature('receipts');
  // A tap on a category changes only this transaction unless you choose all from the merchant
  // (QA 2026-12-17 #17): a merchant rule is permanent, so it is never the default.
  const [remember, setRemember] = useState(false);
  const [notes, setNotes] = useState(transaction.notes ?? '');
  const [message, setMessage] = useState<string | null>(null);
  const [selected, setSelected] = useState(transaction.categoryId);
  const [recurring, setRecurring] = useState(transaction.recurring);
  const [fixedCost, setFixedCost] = useState(transaction.fixedCost);
  const [excluded, setExcluded] = useState(transaction.excluded);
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

  const saved = (text: string) => setMessage(text);

  const pick = (categoryId: number) => {
    const before = selected;
    setSelected(categoryId);
    setMessage(null);
    // The database marks a Subscriptions charge recurring (migration 0047); show it right away.
    if (categories.find((c) => c.id === categoryId)?.name.toLowerCase() === 'subscriptions') setRecurring(true);
    start(async () => {
      const result = await act(() => categorize(transaction.id, categoryId, remember));
      if (!result.ok) {
        setSelected(before);
        return setMessage(result.error);
      }
      const others = result.data.alsoUpdated;
      const name = categories.find((c) => c.id === categoryId)?.name ?? 'category';
      router.refresh();
      // Stays open, so notes and marks can follow; Close or Done when finished.
      saved(
        result.data.ruleText
          ? `Saved: ${name}, and a rule for “${result.data.ruleText}”${others > 0 ? ` filed ${others} other transaction${others === 1 ? '' : 's'} too` : ''}.`
          : `Saved: ${name}.`,
      );
    });
  };

  const changeFlags = (next: { recurring: boolean; fixedCost: boolean }) => {
    setRecurring(next.recurring);
    setFixedCost(next.fixedCost);
    setMessage(null);
    start(async () => {
      const result = await act(() => setFlags(transaction.id, next, remember));
      if (!result.ok) return;
      router.refresh();
      const others = result.data.alsoUpdated;
      saved(others > 0 ? `Saved. ${others} other ${merchant} transaction${others === 1 ? '' : 's'} updated too.` : 'Saved.');
    });
  };

  const saveNotes = () => {
    if ((transaction.notes ?? '') === notes) return;
    start(async () => {
      const result = await act(() => saveTransaction(transaction.id, { notes }));
      if (!result.ok) return;
      router.refresh();
      saved('Note saved.');
    });
  };

  const toggleExcluded = () =>
    start(async () => {
      const next = !excluded;
      const result = await act(() => saveTransaction(transaction.id, { excluded: next }));
      if (!result.ok) return;
      setExcluded(next);
      router.refresh();
      saved(next ? 'Saved: left out of reports.' : 'Saved: counted in reports again.');
    });

  const remove = () =>
    start(async () => {
      const result = await act(() => removeManualEntry(transaction.id));
      setConfirmDelete(false);
      if (!result.ok) return;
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
              {excluded && <Pill>Left out of reports</Pill>}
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
          <p className="mb-3 text-xs text-muted" data-testid="autosave-note">
            Changes save automatically.
          </p>
          <ApplyTo merchant={merchant} remember={remember} onChange={setRemember} disabled={pending} />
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
        </div>
        {/* Always the same height (two lines), so a "Saved" note appearing never shrinks the list above
            and cuts off the row of categories just tapped (polish 2026-12-18). Screen readers still
            hear the whole note when it's longer. */}
        <p
          className={`${SHEET_STATUS_CLASS} ${message ? 'text-accent' : 'text-transparent'}`}
          role="status"
          aria-live="polite"
          data-testid="sheet-status"
        >
          {message ?? ' '}
        </p>

        <div className="pb-safe-pad flex flex-wrap justify-between gap-2 border-t border-line p-4">
          <button type="button" onClick={toggleExcluded} disabled={pending} className={buttonClass.ghost}>
            {excluded ? 'Count in reports again' : 'Leave out of reports'}
          </button>
          {selected !== null && (
            <button
              type="button"
              disabled={pending}
              onClick={() =>
                start(async () => {
                  const result = await act(() => categorize(transaction.id, null, false));
                  if (!result.ok) return;
                  setSelected(null);
                  router.refresh();
                  saved('Category cleared.');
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

/**
 * Where a category or mark goes (QA 2026-12-17 #17): this transaction only (the default), or every
 * transaction from the merchant, which saves a rule. One control for both, so a tap never makes a
 * permanent rule by surprise.
 */
export function ApplyTo({
  merchant,
  remember,
  onChange,
  disabled,
}: {
  merchant: string;
  remember: boolean;
  onChange: (remember: boolean) => void;
  disabled?: boolean;
}) {
  const options = [
    { value: false, label: 'This transaction' },
    { value: true, label: `All from “${merchant}”`, note: 'creates a rule' },
  ];
  return (
    <div className="mb-4">
      <p id="apply-to" className="mb-1 text-sm font-medium">
        Apply to
      </p>
      <div role="radiogroup" aria-labelledby="apply-to" className="grid grid-cols-2 gap-1 rounded-xl bg-surface-2 p-1">
        {options.map((o) => (
          <button
            key={String(o.value)}
            type="button"
            role="radio"
            aria-checked={remember === o.value}
            disabled={disabled}
            onClick={() => onChange(o.value)}
            className="min-h-11 min-w-0 rounded-lg px-2 py-1 text-sm text-muted transition aria-checked:bg-surface aria-checked:font-semibold aria-checked:text-ink aria-checked:shadow-sm"
          >
            <span className="block break-words">{o.label}</span>
            {o.note && <span className="block text-xs font-normal text-muted">({o.note})</span>}
          </button>
        ))}
      </div>
      {remember && <p className="mt-1 text-xs text-muted">Also files past and future transactions from it. Rules are in Settings → Rules.</p>}
    </div>
  );
}
