'use client';

import { Search, Sparkles } from 'lucide-react';
import { useMemo, useState } from 'react';
import { propertiesOf } from '@/lib/categories';
import { chipLabels, fitsSign } from '@/lib/review';
import type { CategoryRow } from '@/server/data';

type Section = { key: string; title: string; filter: (c: CategoryRow) => boolean; rank?: number };

const SECTIONS: Section[] = [
  { key: 'job', title: 'Job income', filter: (c) => c.kind === 'income' && c.area === 'job' },
  { key: 'benefit', title: 'Credit card benefits', filter: (c) => c.kind === 'income' && c.area === 'card_benefit' },
  { key: 'biz-in', title: 'Business income', filter: (c) => c.kind === 'income' && c.area === 'business' },
  { key: 'other-in', title: 'Other income', filter: (c) => c.kind === 'income' && c.area === 'personal' },
  { key: 'personal', title: 'Personal spending', filter: (c) => c.kind === 'expense' && c.area === 'personal' },
  { key: 'biz-out', title: 'Business expenses', filter: (c) => c.kind === 'expense' && c.area === 'business' },
  { key: 'other-out', title: 'Other spending', filter: (c) => c.kind === 'expense' && (c.area === 'job' || c.area === 'card_benefit') },
  { key: 'transfer', title: 'Not income or spending', filter: (c) => c.kind === 'transfer' },
];

/**
 * Category chips grouped by area. Money in shows income (and transfers); money out shows spending
 * (and transfers); the other side is one tap away, for a refund say (QA 2026-12-17 #25). A
 * suggested category comes first and is highlighted.
 */
export function CategoryPicker({
  categories,
  selectedId,
  amountCents,
  onPick,
  disabled,
  suggestedId = null,
  mixed = false,
}: {
  categories: CategoryRow[];
  selectedId: number | null;
  amountCents: number;
  onPick: (id: number) => void;
  disabled?: boolean;
  /** Highlighted and listed first: from a rule, how this merchant was filed before, or Plaid. */
  suggestedId?: number | null;
  /** Money in and out together (several transactions at once): every category shows. */
  mixed?: boolean;
}) {
  const [query, setQuery] = useState('');
  const [showAll, setShowAll] = useState(false);
  const labels = useMemo(() => chipLabels(categories), [categories]);
  const { sections, hidden } = useMemo(() => {
    const incomeFirst = amountCents > 0;
    // Each investment property is its own section, holding both its income and its costs.
    const properties: Section[] = propertiesOf(categories).map((p) => ({
      key: `property-${p.id}`,
      title: `Business investment · ${p.name}`,
      filter: (c) => c.parentId === p.id,
      rank: 1,
    }));
    const topLevel = (s: Section): Section => ({ ...s, filter: (c) => c.parentId === null && s.filter(c) });
    const rank = (s: Section) => {
      if (s.rank !== undefined) return s.rank;
      if (s.key === 'transfer') return 3;
      const income = ['job', 'benefit', 'biz-in', 'other-in'].includes(s.key);
      return income === incomeFirst ? 0 : 2;
    };
    const ordered = [...SECTIONS.map(topLevel), ...properties].sort((a, b) => rank(a) - rank(b));
    const q = query.trim().toLowerCase();
    const parentName = new Map(propertiesOf(categories).map((p) => [p.id, p.name.toLowerCase()]));
    const matches = (c: CategoryRow) =>
      !q || c.name.toLowerCase().includes(q) || (c.parentId !== null && (parentName.get(c.parentId) ?? '').includes(q));
    // A search looks everywhere; the one picked or suggested always shows.
    const shown = (c: CategoryRow) => mixed || showAll || q !== '' || fitsSign(c.kind, amountCents) || c.id === selectedId || c.id === suggestedId;
    let hidden = 0;
    const sections = ordered
      .map((s) => {
        const all = categories.filter((c) => c.kind !== 'group' && s.filter(c) && matches(c));
        const items = all
          .filter(shown)
          .sort((a, b) => (s.key.startsWith('property-') ? a.sortOrder - b.sortOrder || a.id - b.id : 0));
        hidden += all.length - items.length;
        return { ...s, items };
      })
      .filter((s) => s.items.length > 0);
    return { sections, hidden };
  }, [categories, amountCents, query, showAll, selectedId, suggestedId, mixed]);
  const suggested = suggestedId === null ? undefined : categories.find((c) => c.id === suggestedId && c.kind !== 'group');

  const chip = (c: CategoryRow, extra = '') => (
    <button
      key={c.id}
      type="button"
      disabled={disabled}
      aria-pressed={c.id === selectedId}
      onClick={() => onPick(c.id)}
      className={`inline-flex min-h-11 items-center gap-1.5 rounded-full border border-line bg-surface px-3 py-2 text-sm transition hover:border-accent aria-pressed:border-accent aria-pressed:bg-accent-soft aria-pressed:font-semibold aria-pressed:text-accent disabled:opacity-50 ${
        c.id === suggestedId ? 'border-accent ring-2 ring-accent/30' : ''
      } ${extra}`}
    >
      <span aria-hidden>{c.emoji}</span>
      {labels.get(c.id) ?? c.name}
    </button>
  );

  return (
    <div>
      <label className="relative mb-3 block">
        <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted" aria-hidden />
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Find a category"
          aria-label="Find a category"
          className="w-full rounded-xl border border-line bg-surface-2 py-2.5 pl-9 pr-3 text-base outline-none focus:border-accent sm:text-sm"
        />
      </label>
      <div className="space-y-4">
        {suggested && !query && (
          <div data-testid="suggested">
            <h3 className="mb-2 flex items-center gap-1 text-xs font-semibold uppercase tracking-wide text-accent">
              <Sparkles className="size-3.5" aria-hidden /> Suggested
            </h3>
            <div className="flex flex-wrap gap-2">{chip(suggested)}</div>
          </div>
        )}
        {sections.map((section) => (
          <div key={section.key}>
            <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted">{section.title}</h3>
            <div className="flex flex-wrap gap-2">{section.items.map((c) => chip(c))}</div>
          </div>
        ))}
        {sections.length === 0 && <p className="text-sm text-muted">No category matches “{query}”.</p>}
        {(hidden > 0 || showAll) && !query && (
          <button type="button" className="min-h-11 text-sm font-medium text-accent" onClick={() => setShowAll(!showAll)}>
            {showAll
              ? amountCents > 0
                ? 'Hide spending categories'
                : 'Hide income categories'
              : amountCents > 0
                ? 'Show spending categories too (for a refund)'
                : 'Show income categories too'}
          </button>
        )}
      </div>
    </div>
  );
}
