"use client";

import { CircleMinus, CirclePlus } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { resumeUpcoming, stopUpcoming } from "@/app/actions";
import { longDate, money, shortDate } from "@/lib/format";
import type { Prediction } from "@/lib/predictions";
import { amountText, CADENCE, upcomingHref } from "@/lib/upcoming";
import { ConfirmDialog } from "./ConfirmDialog";
import { Empty } from "./ui";

const iconButton =
  "grid size-9 shrink-0 place-items-center rounded-full text-muted transition hover:bg-surface-2 disabled:opacity-50";

function sourceText(p: Prediction) {
  if (p.source === "mortgage") return "Mortgage payment, from its schedule";
  if (p.source === "income")
    return `${CADENCE[p.cadence]} · income you entered`;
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
              });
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
              await resumeUpcoming(row.key);
              setOpen(false);
              router.refresh();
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
                  <span className="pb-1">
                    <StopButton p={p} />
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
