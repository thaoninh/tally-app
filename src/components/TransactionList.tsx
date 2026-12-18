'use client';

import { Check } from 'lucide-react';
import { useMemo, useState } from 'react';
import { categoryLabel } from '@/lib/categories';
import { accountNameParts } from '@/lib/account-names';
import { amountTone, longDate, shortDate, signedMoney, todayIso } from '@/lib/format';
import type { CategoryRow, TransactionRow } from '@/server/data';
import { BulkCategorySheet } from './BulkCategorySheet';
import { TransactionSheet } from './TransactionSheet';
import { buttonClass } from './ui';

export function TransactionList({
  rows,
  categories,
  showDates = true,
  datesInRows = false,
  highlight,
  selectable = false,
}: {
  rows: TransactionRow[];
  categories: CategoryRow[];
  showDates?: boolean;
  /** Each row says its day: for a list not in date order, shown without day headings. */
  datesInRows?: boolean;
  /** Rows to mark as new, such as the ones a notification was about. */
  highlight?: ReadonlySet<number>;
  /** Shows a Select button for filing several transactions under one category at once (bug #19). */
  selectable?: boolean;
}) {
  const [openId, setOpenId] = useState<number | null>(null);
  const [selecting, setSelecting] = useState(false);
  const [picked, setPicked] = useState<ReadonlySet<number>>(new Set());
  const [bulkOpen, setBulkOpen] = useState(false);
  const toggle = (id: number) =>
    setPicked((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  const stopSelecting = () => {
    setSelecting(false);
    setPicked(new Set());
    setBulkOpen(false);
  };
  const pickedRows = rows.filter((r) => picked.has(r.id));
  const allPicked = rows.length > 0 && pickedRows.length === rows.length;
  const byId = useMemo(() => new Map(categories.map((c) => [c.id, c])), [categories]);
  const groups = useMemo(() => {
    const map = new Map<string, TransactionRow[]>();
    for (const row of rows) map.set(row.date, [...(map.get(row.date) ?? []), row]);
    return [...map.entries()];
  }, [rows]);
  const open = rows.find((r) => r.id === openId);
  // Without day headings (an amount sort) each row says its day, with the year when it isn't this one.
  const thisYear = todayIso().slice(0, 4);
  const rowDate = (iso: string) => (iso.slice(0, 4) === thisYear ? shortDate(iso) : `${shortDate(iso)}, ${iso.slice(0, 4)}`);

  const item = (row: TransactionRow) => {
    const category = row.categoryId === null ? null : byId.get(row.categoryId);
    const isNew = highlight?.has(row.id) ?? false;
    const isPicked = selecting && picked.has(row.id);
    const account = accountNameParts({ name: row.accountName, institutionName: row.accountInstitution ?? null, mask: row.accountMask ?? null });
    return (
      <li key={row.id} data-new={isNew || undefined}>
        <button
          type="button"
          onClick={() => (selecting ? toggle(row.id) : setOpenId(row.id))}
          aria-pressed={selecting ? isPicked : undefined}
          className={`flex w-full items-center gap-3 px-1 py-3 text-left transition sm:rounded-xl sm:px-3 ${isPicked || isNew ? 'bg-accent-soft hover:bg-accent-soft/70' : 'hover:bg-surface-2'}`}
        >
          {selecting ? (
            <span
              className={`grid size-10 shrink-0 place-items-center rounded-full border-2 ${isPicked ? 'border-accent bg-accent text-accent-ink' : 'border-line bg-surface'}`}
              aria-hidden
            >
              {isPicked && <Check className="size-5" />}
            </span>
          ) : (
            <span
              className={`grid size-10 shrink-0 place-items-center rounded-full text-lg ${category ? 'bg-surface-2' : 'bg-warn-soft'}`}
              aria-hidden
            >
              {category?.emoji ?? '?'}
            </span>
          )}
          <span className="min-w-0 flex-1">
            {/* The name gets the full width and wraps to a second line instead of being cut off on
                phones; badges sit on their own line below it (bug #25). */}
            <span className="line-clamp-2 break-words font-medium">{row.merchant ?? row.name}</span>
            {(isNew || row.source !== 'plaid') && (
              <span className="my-0.5 flex flex-wrap gap-1.5">
                {isNew && <span className="rounded-full bg-accent px-1.5 text-[10px] font-semibold leading-4 text-accent-ink">New</span>}
                {row.source !== 'plaid' && (
                  <span className="rounded-full bg-sky-500/15 px-1.5 text-[10px] font-semibold leading-4 text-sky-700 dark:text-sky-300">{row.source === 'statement' ? 'From statement' : row.source === 'manual' ? (row.addedBy ? `Added by ${row.addedBy.trim().split(/\s+/)[0]}` : 'Added by hand') : 'From report'}</span>
                )}
              </span>
            )}
            <span className="block truncate text-sm text-muted">
              {datesInRows && `${rowDate(row.date)} · `}
              {category ? categoryLabel(category, byId) : <span className="font-medium text-warn">Needs a category</span>}
              {row.recurring ? ' · Recurring' : ''}
              {row.fixedCost ? ' · Fixed cost' : ''}
              {row.pending ? ' · Pending' : ''}
              {row.excluded ? ' · Not counted' : ''}
            </span>
            {/* The account on its own line, bank and last 4 first and kept whole so two cards named
                "CREDIT CARD" differ ("Capital One ••1234 · CREDIT…"); only the name is shortened
                (QA 2026-12-18 C2). With no bank to show, the name comes first and the last 4 stays. */}
            <span className="flex min-w-0 text-xs text-muted" data-testid="row-account">
              {account.bank ? (
                <>
                  <span className="shrink-0 whitespace-nowrap">{account.tail}</span>
                  <span className="truncate">&nbsp;· {account.name}</span>
                </>
              ) : (
                <>
                  <span className="truncate">{account.name}</span>
                  {account.tail && <span className="shrink-0 whitespace-nowrap">&nbsp;{account.tail}</span>}
                </>
              )}
            </span>
          </span>
          <span
            className={`num shrink-0 font-semibold ${amountTone(row.amountCents)} ${row.excluded ? 'line-through opacity-60' : ''}`}
          >
            {signedMoney(row.amountCents)}
          </span>
        </button>
      </li>
    );
  };

  return (
    <>
      {selectable && rows.length > 0 && (
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
          {selecting ? (
            <>
              <button
                type="button"
                onClick={() => setPicked(allPicked ? new Set() : new Set(rows.map((r) => r.id)))}
                className={`${buttonClass.ghost} min-h-11`}
              >
                {allPicked ? 'Select none' : `Select all ${rows.length}`}
              </button>
              <button type="button" onClick={stopSelecting} className={`${buttonClass.ghost} min-h-11`}>
                Cancel
              </button>
            </>
          ) : (
            <button type="button" onClick={() => setSelecting(true)} className={`${buttonClass.secondary} ml-auto min-h-11`}>
              <Check className="size-4" aria-hidden /> Select
            </button>
          )}
        </div>
      )}
      {showDates ? (
        <div className="space-y-4">
          {groups.map(([date, list]) => (
            <div key={date}>
              <h3 className="sticky top-[52px] z-10 bg-bg/95 py-1 text-xs font-semibold uppercase tracking-wide text-muted backdrop-blur md:top-0">
                {longDate(date)}
              </h3>
              <ul className="divide-y divide-line">{list.map(item)}</ul>
            </div>
          ))}
        </div>
      ) : (
        <ul className="divide-y divide-line">{rows.map(item)}</ul>
      )}
      {/* Room so the floating bar never covers the last row. */}
      {selecting && <div className="h-20" aria-hidden />}
      {selecting && (
        <div
          role="region"
          aria-label="Selected transactions"
          className="fixed inset-x-0 bottom-[calc(4.25rem+env(safe-area-inset-bottom))] z-40 px-4 md:bottom-6"
        >
          <div className="mx-auto flex max-w-md items-center justify-between gap-3 rounded-2xl border border-line bg-surface p-3 shadow-lg">
            <span className="text-sm font-medium" aria-live="polite">
              {pickedRows.length === 0 ? 'Tap transactions to select' : `${pickedRows.length} selected`}
            </span>
            <button
              type="button"
              disabled={pickedRows.length === 0}
              onClick={() => setBulkOpen(true)}
              className={`${buttonClass.primary} min-h-11`}
            >
              Set category
            </button>
          </div>
        </div>
      )}
      {bulkOpen && pickedRows.length > 0 && (
        <BulkCategorySheet
          transactions={pickedRows}
          categories={categories}
          onClose={() => setBulkOpen(false)}
          onDone={stopSelecting}
        />
      )}
      {open && <TransactionSheet key={open.id} transaction={open} categories={categories} onClose={() => setOpenId(null)} />}
    </>
  );
}
