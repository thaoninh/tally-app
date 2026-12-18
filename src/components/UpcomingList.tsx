"use client";

import { NETWORK_ERROR, offline } from "@/lib/friendly-error";
import { CircleCheck, CircleMinus, CirclePlus, Plus, Trash2, X } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, useTransition } from "react";
import { resumeUpcoming, stopUpcoming } from "@/app/actions";
import {
  addExpected,
  markUpcomingPaid,
  removeExpected,
  undoRemoveExpected,
  undoUpcomingPaid,
} from "@/app/actions-upcoming";
import { longDate, money, shortDate } from "@/lib/format";
import { largeAmountQuestion } from "@/lib/amount-limit";
import { entryAmountProblem, LARGE_ENTRY_CENTS, toCents } from "@/lib/manual-entry";
import { dueOf, type Prediction } from "@/lib/predictions";
import { amountText, CADENCE, upcomingHref } from "@/lib/upcoming";
import { ConfirmDialog } from "./ConfirmDialog";
import { useAction, useConfirm, useToast } from "./Feedback";
import { buttonClass, Empty } from "./ui";

const iconButton =
  "grid size-11 shrink-0 place-items-center rounded-full text-muted transition hover:bg-surface-2 disabled:opacity-50";

function sourceText(p: Prediction) {
  if (p.source === "mortgage") return "Mortgage payment, from its schedule";
  if (p.source === "income")
    return `${CADENCE[p.cadence]} · income you entered`;
  if (p.source === "expected")
    return `${CADENCE[p.cadence]} · added by you${p.due ? ` · due ${shortDate(p.due)}` : ""}`;
  return `${CADENCE[p.cadence]}${p.accountName ? ` · ${p.accountName}` : ""}${p.lastDate ? ` · last ${shortDate(p.lastDate)}` : ""}`;
}

/** The "Will no longer happen" button with its confirm window. */
export function StopButton({
  p,
  after,
}: {
  p: Pick<Prediction, "key" | "label" | "amountCents">;
  after?: () => void;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  return (
    <>
      <button
        type="button"
        className={`${iconButton} hover:text-neg`}
        title="Will no longer happen"
        aria-label={`${p.label}: will no longer happen`}
        onClick={() => setOpen(true)}
      >
        <CircleMinus className="size-5" aria-hidden />
      </button>
      {open && (
        <ConfirmDialog
          open
          title="Will no longer happen?"
          confirmLabel="Remove"
          danger
          busy={pending}
          onCancel={() => setOpen(false)}
          onConfirm={() =>
            start(async () => {
              const r = await stopUpcoming({
                key: p.key,
                label: p.label,
                amountCents: p.amountCents,
              }).catch(offline);
              if (!r.ok) return setError(r.error);
              setOpen(false);
              router.refresh();
              after?.();
            })
          }
        >
          <p>
            <strong className="text-ink">{p.label}</strong> (
            {money(Math.abs(p.amountCents))}) won&apos;t be expected any more,
            here or in the Sunday notification. If it charges you again, Tally
            expects it again on its own.
          </p>
          {error && <p className="mt-2 text-neg">{error}</p>}
        </ConfirmDialog>
      )}
    </>
  );
}

/** The "Expect it again" button with its confirm window. */
export function ResumeButton({ row }: { row: { key: string; label: string } }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [pending, start] = useTransition();
  const act = useAction();
  return (
    <>
      <button
        type="button"
        className={`${iconButton} hover:text-accent`}
        title="Expect it again"
        aria-label={`${row.label}: expect it again`}
        onClick={() => setOpen(true)}
      >
        <CirclePlus className="size-5" aria-hidden />
      </button>
      {open && (
        <ConfirmDialog
          open
          title="Expect it again?"
          confirmLabel="Add back"
          busy={pending}
          onCancel={() => setOpen(false)}
          onConfirm={() =>
            start(async () => {
              const done = await act(() => resumeUpcoming(row.key));
              setOpen(false);
              if (done.ok) router.refresh();
            })
          }
        >
          <p>
            <strong className="text-ink">{row.label}</strong> goes back into
            Upcoming and the Sunday notification.
          </p>
        </ConfirmDialog>
      )}
    </>
  );
}

/** Money in is green and money out is red, so the two read apart at a glance. */
export function tone(cents: number) {
  return cents > 0
    ? {
        tile: "border-l-pos bg-[color-mix(in_srgb,var(--pos)_7%,transparent)]",
        text: "text-pos",
      }
    : {
        tile: "border-l-neg bg-[color-mix(in_srgb,var(--neg)_6%,transparent)]",
        text: "text-neg",
      };
}

export function UpcomingList({ predictions }: { predictions: Prediction[] }) {
  if (predictions.length === 0)
    return (
      <Empty>
        Nothing expected. Tally needs a few months of history to spot patterns.
      </Empty>
    );
  const days = [...new Set(predictions.map((p) => p.date))];
  return (
    <div className="space-y-4">
      {days.map((day) => (
        <section key={day}>
          <h3 className="mb-1 text-xs font-semibold uppercase tracking-wide text-muted">
            {longDate(day)}
          </h3>
          <ul className="divide-y divide-line overflow-hidden rounded-xl border border-line">
            {predictions
              .filter((p) => p.date === day)
              .map((p) => (
                <li
                  key={`${p.key}-${p.date}`}
                  className={`flex items-end gap-1 border-l-4 pr-1.5 transition hover:bg-surface-2 ${tone(p.amountCents).tile}`}
                >
                  <Link
                    href={upcomingHref(p.key)}
                    className="min-w-0 flex-1 py-3 pl-3"
                  >
                    <span className="block break-words text-sm font-medium">
                      {p.label}
                    </span>
                    <span className="mt-0.5 flex items-baseline justify-between gap-3">
                      <span className="min-w-0 text-xs text-muted">
                        {sourceText(p)}
                      </span>
                      <span
                        className={`num shrink-0 text-sm font-semibold ${tone(p.amountCents).text}`}
                      >
                        <span className="sr-only">
                          {p.amountCents > 0 ? "Money in " : "Money out "}
                        </span>
                        {amountText(p)}
                      </span>
                    </span>
                  </Link>
                  <span className="flex pb-0.5">
                    <PaidButton p={p} />
                    {p.source === "expected" ? <DeleteExpectedButton p={p} /> : <StopButton p={p} />}
                  </span>
                </li>
              ))}
          </ul>
        </section>
      ))}
    </div>
  );
}

export function StoppedList({
  rows,
}: {
  rows: {
    key: string;
    label: string;
    amountCents: number;
    stoppedOn: string;
  }[];
}) {
  if (rows.length === 0)
    return (
      <p className="text-sm text-muted">
        None. Tap the minus on anything above that was cancelled.
      </p>
    );
  return (
    <ul className="divide-y divide-line text-sm">
      {rows.map((r) => (
        <li key={r.key} className="flex items-center gap-2 py-2">
          <Link href={upcomingHref(r.key)} className="min-w-0 flex-1">
            <span className="block break-words">{r.label}</span>
            <span className="block text-xs text-muted">
              {money(Math.abs(r.amountCents))} · stopped {longDate(r.stoppedOn)}
            </span>
          </Link>
          <ResumeButton row={r} />
        </li>
      ))}
    </ul>
  );
}

/** "Paid" / "Received" on one expected payment, with Undo (QA 2026-12-17 #20). */
export function PaidButton({ p }: { p: Prediction }) {
  const router = useRouter();
  const act = useAction();
  const toast = useToast();
  const [pending, start] = useTransition();
  const incoming = p.amountCents > 0;
  const mark = { key: p.key, due: dueOf(p), label: p.label, amountCents: p.amountCents };
  return (
    <button
      type="button"
      className={`${iconButton} hover:text-pos`}
      title={incoming ? "Mark received" : "Mark paid"}
      aria-label={`${p.label}: mark ${incoming ? "received" : "paid"}`}
      disabled={pending}
      onClick={() =>
        start(async () => {
          const done = await act(() => markUpcomingPaid(mark));
          if (!done.ok) return;
          router.refresh();
          toast.success(`${p.label} marked ${incoming ? "received" : "paid"}`, {
            label: "Undo",
            run: () =>
              void act(() => undoUpcomingPaid({ key: mark.key, due: mark.due })).then((r) => r.ok && router.refresh()),
          });
        })
      }
    >
      <CircleCheck className="size-5" aria-hidden />
    </button>
  );
}

/** Deletes a bill you added, with Undo. */
export function DeleteExpectedButton({ p }: { p: Prediction }) {
  const router = useRouter();
  const act = useAction();
  const toast = useToast();
  const confirm = useConfirm();
  const [pending, start] = useTransition();
  const id = Number(p.key.split(":")[1]);
  return (
    <button
      type="button"
      className={`${iconButton} hover:text-neg`}
      title="Delete"
      aria-label={`${p.label}: delete`}
      disabled={pending}
      onClick={async () => {
        if (p.cadence === "monthly") {
          const ok = await confirm({
            title: `Delete ${p.label}?`,
            body: "It repeats every month; deleting takes away every month. To skip only this one, mark it paid.",
            confirmLabel: "Delete",
            danger: true,
          });
          if (!ok) return;
        }
        start(async () => {
          const done = await act(() => removeExpected(id));
          if (!done.ok) return;
          router.refresh();
          toast.success(`${p.label} deleted`, {
            label: "Undo",
            run: () => void act(() => undoRemoveExpected(id)).then((r) => r.ok && router.refresh()),
          });
        });
      }}
    >
      <Trash2 className="size-5" aria-hidden />
    </button>
  );
}

const field =
  "w-full rounded-xl border border-line bg-surface-2 px-3 py-2.5 text-base outline-none focus:border-accent sm:text-sm";

/** "Add" on Upcoming: a bill or income you expect, once or every month (QA 2026-12-17 #20). */
export function AddExpectedButton({ today }: { today: string }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" className={`${buttonClass.primary} min-h-11`} onClick={() => setOpen(true)}>
        <Plus className="size-4" aria-hidden /> Add
      </button>
      {open && <AddExpectedDialog today={today} onClose={() => setOpen(false)} />}
    </>
  );
}

function AddExpectedDialog({ today, onClose }: { today: string; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const router = useRouter();
  const confirm = useConfirm();
  const toast = useToast();
  const [pending, start] = useTransition();
  const [incoming, setIncoming] = useState(false);
  const [label, setLabel] = useState("");
  const [amount, setAmount] = useState("");
  const [date, setDate] = useState(today);
  const [monthly, setMonthly] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const cents = toCents(amount);
  // The shared hard limit ($100,000,000), said before Save as on Transactions → Add.
  const amountProblem = amount.trim() ? entryAmountProblem(amount) : null;

  useEffect(() => {
    const dialog = ref.current;
    if (dialog && !dialog.open) dialog.showModal();
  }, []);

  // The large-amount question comes before the transition, so it isn't held back by it.
  const save = async () => {
    setError(null);
    if (!label.trim()) return setError(incoming ? "Name it, for example Bonus" : "Name it, for example Water bill");
    if (cents === null || cents <= 0 || amountProblem) return setError(amountProblem ?? "Enter the amount");
    if (!date) return setError("Pick the date it is due");
    if (cents >= LARGE_ENTRY_CENTS) {
      const ok = await confirm(largeAmountQuestion(cents, money));
      if (!ok) return;
    }
    start(async () => {
      const result = await addExpected({ label, amountCents: incoming ? cents : -cents, date, repeat: monthly ? "monthly" : "none" }).catch(() => ({ ok: false as const, error: NETWORK_ERROR }));
      if (!result.ok) return setError(result.error);
      router.refresh();
      toast.success(`${label.trim()} added to Upcoming`);
      onClose();
    });
  };

  return (
    <dialog
      ref={ref}
      onClose={onClose}
      onClick={(e) => e.target === ref.current && onClose()}
      aria-label="Add to Upcoming"
      className="sheet m-0 mt-auto max-h-[92dvh] w-full max-w-none overflow-hidden rounded-t-3xl bg-surface p-0 text-ink sm:m-auto sm:max-w-lg sm:rounded-3xl"
    >
      <form
        className="flex max-h-[92dvh] flex-col"
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        <div className="flex items-center justify-between border-b border-line p-5">
          <h2 className="text-lg font-semibold">{incoming ? "Expect money in" : "Expect a bill"}</h2>
          <button type="button" onClick={onClose} aria-label="Close" className="-mr-2 rounded-lg p-2 text-muted hover:bg-surface-2">
            <X className="size-5" />
          </button>
        </div>
        <div className="flex-1 space-y-4 overflow-y-auto p-5">
          <div role="radiogroup" aria-label="Bill or money in" className="grid grid-cols-2 gap-1 rounded-xl bg-surface-2 p-1">
            {[false, true].map((k) => (
              <button
                key={String(k)}
                type="button"
                role="radio"
                aria-checked={incoming === k}
                onClick={() => setIncoming(k)}
                className={`min-h-11 rounded-lg text-sm font-semibold transition ${
                  incoming === k ? (k ? "bg-surface text-pos shadow-sm" : "bg-surface text-neg shadow-sm") : "text-muted"
                }`}
              >
                {k ? "Money in" : "Bill to pay"}
              </button>
            ))}
          </div>
          <label className="block">
            <span className="mb-1 block text-sm font-medium">Name</span>
            <input value={label} onChange={(e) => setLabel(e.target.value)} maxLength={120} placeholder={incoming ? "Bonus, Tax refund…" : "Water bill, Daycare…"} className={field} autoFocus />
          </label>
          <div className="grid grid-cols-2 gap-4">
            <label className="block">
              <span className="mb-1 block text-sm font-medium">Amount</span>
              <input inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="120.00" className={field} />
              {amountProblem && amountProblem !== "Enter the amount" ? (
                <span className="mt-1 block text-xs text-neg">{amountProblem}</span>
              ) : (
                cents !== null && cents > 0 && <span className="mt-1 block text-xs text-muted">Will save {money(cents)}</span>
              )}
            </label>
            <label className="block">
              <span className="mb-1 block text-sm font-medium">Due</span>
              <input type="date" value={date} min={today} onChange={(e) => setDate(e.target.value)} className={field} />
            </label>
          </div>
          <label className="flex min-h-11 cursor-pointer items-center justify-between gap-3 rounded-xl bg-surface-2 px-4 py-2">
            <span className="text-sm font-medium">Repeats every month</span>
            <input type="checkbox" checked={monthly} onChange={(e) => setMonthly(e.target.checked)} className="size-5 accent-[var(--accent)]" />
          </label>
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
            {pending ? "Saving…" : "Save"}
          </button>
        </div>
      </form>
    </dialog>
  );
}
