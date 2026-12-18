'use client';

import { offline } from '@/lib/friendly-error';
import { Pencil, Plus, X } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState, useTransition, type ReactNode } from 'react';
import { addIncomeSource, editIncomeSource, removeIncomeSource, toggleAllIncome, toggleIncomeSource } from '@/app/actions';
import type { IncomeFrequency } from '@/db/schema';
import { FREQUENCY_LABELS } from '@/lib/income';
import { endDateStep, readIncomeForm } from '@/lib/income-form';
import { runAllSwitch, type AllSwitchPlan } from '@/lib/income-switch';
import type { IncomeSourceRow } from '@/server/income';
import { useAction, useConfirm, useToast } from './Feedback';
import { buttonClass } from './ui';

const field = 'w-full rounded-xl border border-line bg-surface-2 px-3 py-2.5 text-base outline-none focus:border-accent sm:text-sm';

function Labeled({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <label className="block">
      <span className="mb-1 block text-sm font-medium">{label}</span>
      {children}
      {hint && <span className="mt-1 block text-xs text-muted">{hint}</span>}
    </label>
  );
}

const OFFLINE = 'That didn’t work: Tally couldn’t reach the server. Check your connection and try again.';

export type IncomeCategoryOption = { id: number; label: string };

/** On/off switch for one income source. */
export function IncomeSwitch({ source }: { source: IncomeSourceRow }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [on, setOn] = useState(source.enabled);
  const toast = useToast();
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-label={`Count ${source.name} in Cash flow`}
      disabled={pending}
      onClick={() =>
        start(async () => {
          const next = !on;
          setOn(next);
          const result = await toggleIncomeSource(source.id, next).catch(offline);
          if (!result.ok) {
            setOn(!next);
            toast.error(result.error);
          }
          router.refresh();
        })
      }
      className={`relative h-7 w-12 shrink-0 rounded-full transition disabled:opacity-60 ${on ? 'bg-accent' : 'bg-line'}`}
    >
      <span className={`absolute top-0.5 size-6 rounded-full bg-white shadow transition-all ${on ? 'left-[1.375rem]' : 'left-0.5'}`} />
    </button>
  );
}

/**
 * Turns every source on or off, after asking: it used to switch every paycheck off on one tap, then
 * sat faded while the page reloaded, so it looked like nothing happened (QA 2026-12-18).
 */
export function IncomeAllSwitch({ plan }: { plan: AllSwitchPlan }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const act = useAction();
  const confirm = useConfirm();
  return (
    <button
      type="button"
      className={buttonClass.secondary}
      disabled={pending}
      aria-busy={pending}
      onClick={() =>
        void runAllSwitch(plan, confirm, async (enabled) =>
          start(async () => {
            await act(() => toggleAllIncome(enabled), { success: 'Saved' });
            // Also after a failure: the change may have been saved before the connection dropped.
            router.refresh();
          }),
        )
      }
    >
      {pending ? 'Saving…' : plan.label}
    </button>
  );
}

/**
 * Change just the end date, right from the list. Saves a whole date as soon as it's picked; a date
 * typed halfway waits, and leaving the box empty means Never expires (`endDateStep`).
 */
export function EndDateEditor({ source }: { source: IncomeSourceRow }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [draft, setDraft] = useState(source.endDate ?? '');
  const sent = useRef<string | null | undefined>(undefined);
  // A new saved end date (this box's save, or a change from the Edit sheet) replaces what's typed.
  const [shown, setShown] = useState(source.endDate);
  if (shown !== source.endDate) {
    setShown(source.endDate);
    setDraft(source.endDate ?? '');
    setError(null);
  }
  const save = (endDate: string | null) => {
    if (sent.current === endDate) return;
    sent.current = endDate;
    setError(null);
    start(async () => {
      const result = await editIncomeSource(source.id, {
        name: source.name,
        amountCents: source.amountCents,
        frequency: source.frequency,
        startDate: source.startDate,
        endDate,
        categoryId: source.categoryId,
      }).catch(offline);
      sent.current = undefined;
      if (!result.ok) setError(result.error);
      router.refresh();
    });
  };
  const step = (value: string, done: boolean) => {
    const next = endDateStep(value, source.endDate, source.startDate, done);
    if (next.kind === 'save') save(next.endDate);
    else if (next.kind === 'error') setError(next.error);
    else if (next.kind === 'none') setError(null);
  };
  return (
    <div className="flex flex-wrap items-center gap-2 text-sm">
      <span className="text-muted">Ends</span>
      <input
        type="date"
        aria-label={`End date for ${source.name}`}
        aria-invalid={error ? true : undefined}
        value={draft}
        min={source.startDate}
        onChange={(e) => {
          setDraft(e.target.value);
          setError(null);
          step(e.target.value, false);
        }}
        onBlur={(e) => step(e.target.value, true)}
        className="rounded-lg border border-line bg-surface-2 px-2 py-1 text-sm outline-none focus:border-accent"
      />
      {source.endDate ? (
        <button
          type="button"
          className="min-h-11 text-xs font-medium text-accent"
          disabled={pending}
          onClick={() => {
            setDraft('');
            save(null);
          }}
        >
          Never expire
        </button>
      ) : (
        <span className="text-xs text-muted">Never expires</span>
      )}
      {error && (
        <span className="w-full text-xs text-neg" role="alert">
          {error}
        </span>
      )}
    </div>
  );
}

export function IncomeButton({
  source,
  categories,
  defaultCategoryId,
  today,
}: {
  source?: IncomeSourceRow;
  categories: IncomeCategoryOption[];
  defaultCategoryId: number | null;
  today: string;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      {source ? (
        <button type="button" className={buttonClass.ghost} onClick={() => setOpen(true)} aria-label={`Edit ${source.name}`}>
          <Pencil className="size-4" aria-hidden /> Edit
        </button>
      ) : (
        <button type="button" className={buttonClass.primary} onClick={() => setOpen(true)}>
          <Plus className="size-4" aria-hidden /> Recurring income
        </button>
      )}
      {open && <IncomeDialog source={source} categories={categories} defaultCategoryId={defaultCategoryId} today={today} onClose={() => setOpen(false)} />}
    </>
  );
}

function IncomeDialog({
  source,
  categories,
  defaultCategoryId,
  today,
  onClose,
}: {
  source?: IncomeSourceRow;
  categories: IncomeCategoryOption[];
  defaultCategoryId: number | null;
  today: string;
  onClose: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const router = useRouter();
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [name, setName] = useState(source?.name ?? '');
  const [amount, setAmount] = useState(source ? (source.amountCents / 100).toFixed(2) : '');
  const [frequency, setFrequency] = useState<IncomeFrequency>(source?.frequency ?? 'biweekly');
  const [startDate, setStartDate] = useState(source?.startDate ?? today);
  const [expires, setExpires] = useState(Boolean(source?.endDate));
  const [endDate, setEndDate] = useState(source?.endDate ?? '');
  const [categoryId, setCategoryId] = useState(String(source?.categoryId ?? defaultCategoryId ?? ''));
  const confirm = useConfirm();
  const toast = useToast();

  useEffect(() => {
    const dialog = ref.current;
    if (dialog && !dialog.open) dialog.showModal();
  }, []);

  const save = () =>
    start(async () => {
      setError(null);
      const form = readIncomeForm({ name, amount, frequency, startDate, expires, endDate, categoryId });
      if (!form.ok) return setError(form.error);
      const { input } = form;
      const result = source ? await editIncomeSource(source.id, input) : await addIncomeSource(input);
      if (!result.ok) return setError(result.error);
      router.refresh();
      onClose();
    });

  const remove = async () => {
    if (!source) return;
    const ok = await confirm({
      title: `Remove ${source.name}?`,
      body: 'Its deposits stop counting in Cash flow. Your transactions are not affected.',
      confirmLabel: 'Remove',
      danger: true,
    });
    if (!ok) return;
    start(async () => {
      // The error goes in the sheet: a toast would sit under this modal sheet's backdrop.
      const result = await removeIncomeSource(source.id).catch(() => ({ ok: false as const, error: OFFLINE }));
      if (!result.ok) return setError(result.error);
      router.refresh();
      onClose();
      toast.success(`${source.name} removed`);
    });
  };

  return (
    <dialog
      ref={ref}
      onClose={onClose}
      onClick={(e) => e.target === ref.current && onClose()}
      aria-label={source ? `Edit ${source.name}` : 'Add income'}
      className="sheet m-0 mt-auto max-h-[92dvh] w-full max-w-none overflow-hidden rounded-t-3xl bg-surface p-0 text-ink sm:m-auto sm:max-w-lg sm:rounded-3xl"
    >
      {/* noValidate: the browser's own date check (the end date's min) blocked Save even with
          "Never expires" picked; readIncomeForm checks the dates instead. */}
      <form
        noValidate
        className="flex max-h-[92dvh] flex-col"
        onSubmit={(e) => {
          e.preventDefault();
          save();
        }}
      >
        <div className="flex items-center justify-between border-b border-line p-5">
          <h2 className="text-lg font-semibold">{source ? `Edit ${source.name}` : 'Add income'}</h2>
          <button type="button" onClick={onClose} aria-label="Close" className="-mr-2 rounded-lg p-2 text-muted hover:bg-surface-2">
            <X className="size-5" />
          </button>
        </div>
        <div className="flex-1 space-y-4 overflow-y-auto p-5">
          <Labeled label="Name" hint="Whose income it is, for example My paycheck or Husband's paycheck.">
            <input value={name} onChange={(e) => setName(e.target.value)} placeholder="My paycheck" className={field} autoFocus={!source} />
          </Labeled>
          <div className="grid grid-cols-2 gap-4">
            <Labeled label="Each deposit" hint="What lands in the bank, after taxes.">
              <input inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="3,250.00" className={field} />
            </Labeled>
            <Labeled label="How often">
              <select value={frequency} onChange={(e) => setFrequency(e.target.value as IncomeFrequency)} className={field}>
                {(Object.keys(FREQUENCY_LABELS) as IncomeFrequency[]).map((f) => (
                  <option key={f} value={f}>
                    {FREQUENCY_LABELS[f]}
                  </option>
                ))}
              </select>
            </Labeled>
          </div>
          <Labeled
            label="First deposit"
            hint={frequency === 'semimonthly' ? 'Deposits count on the 15th and the last day of each month from this date.' : 'Later deposits follow from this date.'}
          >
            <input type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} className={field} />
          </Labeled>
          <fieldset className="space-y-2">
            <legend className="mb-1 text-sm font-medium">Expires</legend>
            <label className="flex items-center gap-2 text-sm">
              <input type="radio" name="expires" checked={!expires} onChange={() => setExpires(false)} /> Never expires
            </label>
            <label className="flex items-center gap-2 text-sm">
              <input type="radio" name="expires" checked={expires} onChange={() => setExpires(true)} /> Ends on
              <input
                type="date"
                value={endDate}
                min={startDate}
                onChange={(e) => {
                  setEndDate(e.target.value);
                  setExpires(true);
                }}
                aria-label="End date"
                className="rounded-lg border border-line bg-surface-2 px-2 py-1 text-sm outline-none focus:border-accent"
              />
            </label>
            <p className="text-xs text-muted">You can change this any time; deposits after the end date stop counting.</p>
          </fieldset>
          <Labeled label="Counts as" hint="The Cash flow category it's filed under.">
            <select value={categoryId} onChange={(e) => setCategoryId(e.target.value)} className={field}>
              {categories.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.label}
                </option>
              ))}
            </select>
          </Labeled>
          {error && (
            <p className="text-sm text-neg" role="alert">
              {error}
            </p>
          )}
        </div>
        <div className="pb-safe-pad flex justify-between gap-2 border-t border-line p-4">
          {source ? (
            <button type="button" className={buttonClass.danger} disabled={pending} onClick={remove}>
              Remove
            </button>
          ) : (
            <span />
          )}
          <button className={buttonClass.primary} disabled={pending}>
            {pending ? 'Saving…' : 'Save'}
          </button>
        </div>
      </form>
    </dialog>
  );
}
