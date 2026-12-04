'use client';

import { Plus, X } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useEffect, useMemo, useRef, useState, useTransition, type ReactNode } from 'react';
import { addManualEntry, editManualEntry, manualEntryChoices } from '@/app/actions';
import { defaultEntryAccount, entryCategoryGroups, toCents } from '@/lib/manual-entry';
import type { CategoryRow, TransactionRow } from '@/server/data';
import type { ManualEntryAccount } from '@/server/manual-transactions';
import { buttonClass } from './ui';

const field = 'w-full rounded-xl border border-line bg-surface-2 px-3 py-2.5 text-base outline-none focus:border-accent sm:text-sm';

type Kind = 'income' | 'expense';

function Labeled({ label, hint, children }: { label: string; hint?: ReactNode; children: ReactNode }) {
  return (
    <label className="block">
      <span className="mb-1 block text-sm font-medium">{label}</span>
      {children}
      {hint && <span className="mt-1 block text-xs text-muted">{hint}</span>}
    </label>
  );
}

/** "Add" button that opens the form for a one-time income or expense (bug #29). */
export function ManualEntryButton({
  accounts,
  categories,
  today,
  kind = 'expense',
  label = 'Add',
  primary = false,
}: {
  accounts: ManualEntryAccount[];
  categories: CategoryRow[];
  today: string;
  kind?: Kind;
  label?: string;
  primary?: boolean;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" className={primary ? buttonClass.primary : buttonClass.secondary} onClick={() => setOpen(true)}>
        <Plus className="size-4" aria-hidden /> {label}
      </button>
      {open && <ManualEntryDialog accounts={accounts} categories={categories} today={today} initialKind={kind} onClose={() => setOpen(false)} />}
    </>
  );
}

/**
 * Edit a transaction you added by hand (bug #22), from its sheet. Loads the account choices when
 * opened, and always offers the account it's in now.
 */
export function EditManualEntry({ entry, categories, onClose }: { entry: TransactionRow; categories: CategoryRow[]; onClose: () => void }) {
  const [accounts, setAccounts] = useState<ManualEntryAccount[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    void manualEntryChoices().then((r) => (r.ok ? setAccounts(r.data) : setError(r.error)));
  }, []);
  if (error) return <p className="mt-2 text-sm text-neg" role="alert">{error}</p>;
  if (!accounts) return <p className="mt-2 text-sm text-muted">Loading…</p>;
  const withCurrent = accounts.some((a) => a.id === entry.accountId)
    ? accounts
    : [{ id: entry.accountId, name: entry.accountName, mask: entry.accountMask, institutionName: null, type: entry.accountType }, ...accounts];
  return <ManualEntryDialog accounts={withCurrent} categories={categories} today={entry.date} initialKind={entry.amountCents > 0 ? 'income' : 'expense'} entry={entry} onClose={onClose} />;
}

function ManualEntryDialog({
  accounts,
  categories,
  today,
  initialKind,
  entry,
  onClose,
}: {
  accounts: ManualEntryAccount[];
  categories: CategoryRow[];
  today: string;
  initialKind: Kind;
  /** Set when editing a transaction already added by hand. */
  entry?: TransactionRow;
  onClose: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const router = useRouter();
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [kind, setKind] = useState<Kind>(initialKind);
  const [amount, setAmount] = useState(entry ? (Math.abs(entry.partOfCents ?? entry.amountCents) / 100).toFixed(2) : '');
  const [date, setDate] = useState(entry?.date ?? today);
  const [description, setDescription] = useState(entry ? (entry.merchant ?? entry.name) : '');
  const [accountId, setAccountId] = useState(String(entry?.accountId ?? defaultEntryAccount(accounts, initialKind) ?? ''));
  const paycheck = categories.find((c) => c.kind === 'income' && c.area === 'job' && c.name === 'Paycheck')?.id;
  const [categoryId, setCategoryId] = useState(
    entry ? (entry.categoryId === null ? '' : String(entry.categoryId)) : initialKind === 'income' && paycheck ? String(paycheck) : '',
  );
  const groups = useMemo(() => entryCategoryGroups(categories, kind), [categories, kind]);

  useEffect(() => {
    const dialog = ref.current;
    if (dialog && !dialog.open) dialog.showModal();
  }, []);

  const switchKind = (next: Kind) => {
    if (next === kind) return;
    setKind(next);
    setCategoryId(next === 'income' && paycheck ? String(paycheck) : '');
    setAccountId(String(defaultEntryAccount(accounts, next) ?? ''));
  };

  const save = () =>
    start(async () => {
      setError(null);
      const amountCents = toCents(amount);
      if (amountCents === null || amountCents <= 0) return setError('Enter the amount');
      if (!description.trim()) return setError(kind === 'income' ? 'Describe it, for example Paycheck or Bonus' : 'Describe it, for example Farmers market');
      if (!date) return setError('Pick the date');
      if (accountId === '') return setError('Pick the account');
      const input = { kind, amountCents, date, description, accountId: Number(accountId), categoryId: categoryId ? Number(categoryId) : null };
      const result = entry ? await editManualEntry(entry.id, input) : await addManualEntry(input);
      if (!result.ok) return setError(result.error);
      router.refresh();
      onClose();
    });

  const title = entry ? `Edit ${kind === 'income' ? 'income' : 'expense'}` : kind === 'income' ? 'Add income' : 'Add an expense';
  return (
    <dialog
      ref={ref}
      onClose={onClose}
      onClick={(e) => e.target === ref.current && onClose()}
      aria-label={title}
      className="sheet m-0 mt-auto max-h-[92dvh] w-full max-w-none overflow-hidden rounded-t-3xl bg-surface p-0 text-ink sm:m-auto sm:max-w-lg sm:rounded-3xl"
    >
      <form
        className="flex max-h-[92dvh] flex-col"
        onSubmit={(e) => {
          e.preventDefault();
          save();
        }}
      >
        <div className="flex items-center justify-between border-b border-line p-5">
          <h2 className="text-lg font-semibold">{title}</h2>
          <button type="button" onClick={onClose} aria-label="Close" className="-mr-2 rounded-lg p-2 text-muted hover:bg-surface-2">
            <X className="size-5" />
          </button>
        </div>
        <div className="flex-1 space-y-4 overflow-y-auto p-5">
          <div role="radiogroup" aria-label="Income or expense" className="grid grid-cols-2 gap-1 rounded-xl bg-surface-2 p-1">
            {(['income', 'expense'] as const).map((k) => (
              <button
                key={k}
                type="button"
                role="radio"
                aria-checked={kind === k}
                onClick={() => switchKind(k)}
                className={`min-h-11 rounded-lg text-sm font-semibold transition ${
                  kind === k ? (k === 'income' ? 'bg-surface text-pos shadow-sm' : 'bg-surface text-neg shadow-sm') : 'text-muted'
                }`}
              >
                {k === 'income' ? 'Money in' : 'Money out'}
              </button>
            ))}
          </div>
          <div className="grid grid-cols-2 gap-4">
            <Labeled label="Amount">
              <input inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="250.00" className={field} autoFocus={!entry} />
            </Labeled>
            <Labeled label="Date">
              <input type="date" value={date} onChange={(e) => setDate(e.target.value)} className={field} />
            </Labeled>
          </div>
          <Labeled label="Description">
            <input
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder={kind === 'income' ? 'Paycheck, Bonus, Gift…' : 'Farmers market, Babysitter…'}
              maxLength={120}
              className={field}
            />
          </Labeled>
          <Labeled
            label={kind === 'income' ? 'Deposited into' : 'Paid from'}
            hint="Only accounts Plaid doesn't connect, or Cash, so the bank never sends a second copy."
          >
            <select value={accountId} onChange={(e) => setAccountId(e.target.value)} className={field}>
              {accounts.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name}
                  {a.mask ? ` ••${a.mask}` : ''}
                  {a.institutionName ? ` · ${a.institutionName}` : ''}
                </option>
              ))}
            </select>
          </Labeled>
          <Labeled label="Category" hint="The Cash flow category it counts under. You can change it later.">
            <select value={categoryId} onChange={(e) => setCategoryId(e.target.value)} className={field}>
              <option value="">No category yet</option>
              {groups.map((g) => (
                <optgroup key={g.area} label={g.area}>
                  {g.options.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.label}
                    </option>
                  ))}
                </optgroup>
              ))}
            </select>
          </Labeled>
          {kind === 'income' && !entry && (
            <p className="rounded-xl bg-surface-2 px-3 py-2 text-xs text-muted">
              Recurring income stays on the Income tab. A deposit you add here takes the place of the Income tab's estimate for that date, so it
              isn't counted twice.
            </p>
          )}
          {error && (
            <p className="text-sm text-neg" role="alert">
              {error}
            </p>
          )}
        </div>
        <div className="pb-safe-pad flex justify-end gap-2 border-t border-line p-4">
          <button type="button" className={buttonClass.ghost} onClick={onClose}>
            Cancel
          </button>
          <button className={buttonClass.primary} disabled={pending}>
            {pending ? 'Saving…' : 'Save'}
          </button>
        </div>
      </form>
    </dialog>
  );
}
