'use client';

import { useState } from 'react';
import { shortDate, money } from '@/lib/format';
import { addedByLine } from '@/lib/manual-entry';
import type { CategoryRow, TransactionRow } from '@/server/data';
import { TransactionSheet } from './TransactionSheet';

/**
 * Transactions you added by hand, listed in Cash flow's "you entered" card (bug #22): what it was,
 * its date and account, who added it and when. Tap one to edit or delete it.
 */
export function EnteredRows({ rows, categories, sign }: { rows: TransactionRow[]; categories: CategoryRow[]; sign: 1 | -1 }) {
  const [openId, setOpenId] = useState<number | null>(null);
  const open = rows.find((r) => r.id === openId);
  const byId = new Map(categories.map((c) => [c.id, c]));
  return (
    <>
      {rows.map((r) => {
        const category = r.categoryId === null ? undefined : byId.get(r.categoryId);
        return (
          <li key={`${r.id}-${r.splitId ?? ''}`}>
            <button
              type="button"
              onClick={() => setOpenId(r.id)}
              className="flex min-h-11 w-full items-center justify-between gap-3 py-2 text-left text-sm hover:bg-surface-2 sm:-mx-2 sm:w-[calc(100%+1rem)] sm:rounded-lg sm:px-2"
            >
              <span className="min-w-0">
                <span className="block break-words font-medium">{r.merchant ?? r.name}</span>
                <span className="block text-xs text-muted">
                  {[shortDate(r.date), r.accountName, category ? `${category.emoji} ${category.name}` : 'No category'].join(' · ')}
                </span>
                <span className="block text-xs text-muted">{addedByLine(r.addedBy, r.createdAt)}</span>
              </span>
              <span className={`num shrink-0 font-semibold ${sign > 0 ? 'text-pos' : ''}`}>
                {sign > 0 ? '+' : '−'}
                {money(Math.abs(r.amountCents))}
              </span>
            </button>
          </li>
        );
      })}
      {open && <TransactionSheet key={open.id} transaction={open} categories={categories} onClose={() => setOpenId(null)} />}
    </>
  );
}
