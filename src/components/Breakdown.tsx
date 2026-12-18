'use client';

import { ChevronDown } from 'lucide-react';
import { useMemo, useState } from 'react';
import { amountTone, longDate, money, signedMoney } from '@/lib/format';
import type { CategoryRow, TransactionRow } from '@/server/data';
import { TransactionSheet } from './TransactionSheet';

export type BreakdownSection = {
  title: string;
  /** How a row counts toward the total: income as received, costs as spent. */
  sign: 1 | -1;
  rows: TransactionRow[];
};

type Group = { key: string; title: string; emoji: string; cents: number; types: Type[] };
type Type = { key: string; title: string; emoji: string; cents: number; rows: TransactionRow[] };

/** Groups rows by property or business (when a category sits under one), then by category. */
function groupRows(rows: TransactionRow[], sign: 1 | -1, byId: Map<number, CategoryRow>): Group[] {
  const groups = new Map<string, Group>();
  for (const row of rows) {
    const category = row.categoryId === null ? null : byId.get(row.categoryId);
    const parent = category?.parentId ? byId.get(category.parentId) : undefined;
    const groupKey = parent ? `g${parent.id}` : category ? `c${category.id}` : 'none';
    const group =
      groups.get(groupKey) ??
      ({
        key: groupKey,
        title: parent?.name ?? category?.name ?? 'Needs a category',
        emoji: parent?.emoji ?? category?.emoji ?? '❔',
        cents: 0,
        types: [],
      } satisfies Group);
    const typeKey = category ? `c${category.id}` : 'none';
    let type = group.types.find((t) => t.key === typeKey);
    if (!type) {
      type = { key: typeKey, title: category?.name ?? 'Needs a category', emoji: category?.emoji ?? '❔', cents: 0, rows: [] };
      group.types.push(type);
    }
    const counted = sign * row.amountCents;
    type.rows.push(row);
    type.cents += counted;
    group.cents += counted;
    groups.set(groupKey, group);
  }
  const list = [...groups.values()];
  for (const g of list) g.types.sort((a, b) => b.cents - a.cents);
  return list.sort((a, b) => b.cents - a.cents);
}

export function Breakdown({ sections, categories }: { sections: BreakdownSection[]; categories: CategoryRow[] }) {
  const byId = useMemo(() => new Map(categories.map((c) => [c.id, c])), [categories]);
  const [openId, setOpenId] = useState<number | null>(null);
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const all = sections.flatMap((s) => s.rows);
  // A part of a split transaction opens the whole transaction.
  const found = all.find((r) => r.id === openId);
  const open = found && found.partOfCents !== undefined ? { ...found, amountCents: found.partOfCents, categoryId: null } : found;
  const toggle = (key: string) =>
    setCollapsed((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });

  return (
    <div className="space-y-4">
      {sections.map((section) => {
        const groups = groupRows(section.rows, section.sign, byId);
        const total = groups.reduce((s, g) => s + g.cents, 0);
        return (
          <section key={section.title} className="card overflow-hidden">
            <div className="flex items-center justify-between border-b border-line bg-surface-2 px-4 py-3">
              <h2 className="font-semibold">
                {section.title}{' '}
                <span className="text-sm font-normal text-muted">
                  · {section.rows.length} transaction{section.rows.length === 1 ? '' : 's'}
                </span>
              </h2>
              {/* Signed as the tile it opens from (polish 2026-12-18 A3): income +$ in green, spending -$ plain. */}
              <span className={`num whitespace-nowrap font-bold ${amountTone(section.sign * total)}`}>{signedMoney(section.sign * total)}</span>
            </div>
            {groups.length === 0 && <p className="px-4 py-6 text-center text-sm text-muted">Nothing in this period.</p>}
            {groups.map((group) => {
              const nested = group.types.length > 1 || group.types[0]?.title !== group.title;
              const groupKey = `${section.title}-${group.key}`;
              return (
                <div key={group.key} className="border-b border-line last:border-b-0">
                  <button
                    type="button"
                    onClick={() => toggle(groupKey)}
                    aria-expanded={!collapsed.has(groupKey)}
                    className="flex w-full items-center gap-2 px-4 py-3 text-left font-semibold hover:bg-surface-2"
                  >
                    <ChevronDown className={`size-4 text-muted transition ${collapsed.has(groupKey) ? '-rotate-90' : ''}`} aria-hidden />
                    <span aria-hidden>{group.emoji}</span>
                    <span className="flex-1">{group.title}</span>
                    <span className={`num whitespace-nowrap ${amountTone(section.sign * group.cents)}`}>{signedMoney(section.sign * group.cents)}</span>
                  </button>
                  {!collapsed.has(groupKey) &&
                    group.types.map((type) => (
                      <div key={type.key} className="pb-2">
                        {nested && (
                          <p className="flex items-center justify-between px-4 pb-1 pl-10 text-sm font-medium text-muted">
                            <span>
                              <span aria-hidden>{type.emoji}</span> {type.title} · {type.rows.length}
                            </span>
                            <span className={`num whitespace-nowrap ${amountTone(section.sign * type.cents)}`}>{signedMoney(section.sign * type.cents)}</span>
                          </p>
                        )}
                        <ul>
                          {type.rows.map((row) => {
                            const counted = section.sign * row.amountCents;
                            return (
                              <li key={`${row.id}-${row.splitId ?? ''}`}>
                                <button
                                  type="button"
                                  onClick={() => setOpenId(row.id)}
                                  className="flex w-full items-center gap-3 py-2 pl-10 pr-4 text-left text-sm hover:bg-surface-2"
                                >
                                  <span className="w-14 shrink-0 text-xs text-muted">{longDate(row.date).replace(/^\w+, /, '').replace(/, \d{4}$/, '')}</span>
                                  <span className="min-w-0 flex-1">
                                    <span className="block break-words">{row.merchant ?? row.name}</span>
                                    <span className="block truncate text-xs text-muted">
                                      {row.accountName}
                                      {row.pending ? ' · Pending' : ''}
                                      {row.partOfCents !== undefined ? ` · Part of ${money(Math.abs(row.partOfCents))}` : ''}
                                      {counted < 0 ? (section.sign === -1 ? ' · Refund' : ' · Money out') : ''}
                                    </span>
                                  </span>
                                  <span className={`num shrink-0 whitespace-nowrap ${amountTone(row.amountCents)}`}>{signedMoney(row.amountCents)}</span>
                                </button>
                              </li>
                            );
                          })}
                        </ul>
                      </div>
                    ))}
                </div>
              );
            })}
          </section>
        );
      })}
      {open && <TransactionSheet key={open.id} transaction={open} categories={categories} onClose={() => setOpenId(null)} />}
    </div>
  );
}
