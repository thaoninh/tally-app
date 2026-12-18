'use client';

import { offline } from '@/lib/friendly-error';
import { Pencil, Search, Trash2 } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useMemo, useState, useTransition } from 'react';
import { addRule, removeRule } from '@/app/actions';
import { editRule } from '@/app/actions-rules';
import { categoryLabel } from '@/lib/categories';
import { filterRules, ruleTextProblem } from '@/lib/rules';
import type { CategoryRow, RuleRow } from '@/server/data';
import { useAction, useConfirm } from './Feedback';
import { buttonClass } from './ui';

const input = 'rounded-xl border border-line bg-surface-2 px-3 py-2 text-base outline-none focus:border-accent sm:text-sm';
const iconButton = 'grid size-11 shrink-0 place-items-center rounded-lg text-muted hover:bg-surface-2 disabled:opacity-50';

function CategorySelect({ categories, value, onChange, label }: { categories: CategoryRow[]; value: number; onChange: (id: number) => void; label: string }) {
  const byId = useMemo(() => new Map(categories.map((x) => [x.id, x])), [categories]);
  return (
    <select value={value} onChange={(e) => onChange(Number(e.target.value))} aria-label={label} className={`${input} min-w-0 max-w-full`}>
      {categories
        .filter((c) => c.kind !== 'group')
        .map((c) => (
          <option key={c.id} value={c.id}>
            {c.emoji} {categoryLabel(c, byId)}
          </option>
        ))}
    </select>
  );
}

/**
 * Settings → Rules: add, find, edit and delete merchant rules (QA 2026-12-17 #16). There can be a
 * hundred or more, so a search box filters them by text, category or account.
 */
export function RuleList({ rules, categories }: { rules: RuleRow[]; categories: CategoryRow[] }) {
  const router = useRouter();
  const act = useAction();
  const confirm = useConfirm();
  const [match, setMatch] = useState('');
  const [categoryId, setCategoryId] = useState<number>(categories.find((c) => c.kind !== 'group')?.id ?? 0);
  const [query, setQuery] = useState('');
  const [editing, setEditing] = useState<number | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const shown = filterRules(rules, query);

  const remove = async (r: RuleRow) => {
    const ok = await confirm({
      title: 'Delete this rule?',
      body: `Transactions containing “${r.match}” stop going to ${r.categoryName} automatically. Ones already filed keep their category.`,
      confirmLabel: 'Delete rule',
      danger: true,
    });
    if (!ok) return;
    start(async () => {
      const done = await act(() => removeRule(r.id), { success: `Rule for “${r.match}” deleted` });
      if (done.ok) router.refresh();
    });
  };

  return (
    <div>
      <form
        className="mb-3 flex flex-wrap gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          start(async () => {
            const result = await addRule(match, categoryId).catch(offline);
            if (!result.ok) return setNote(result.error);
            setNote(`Saved. ${result.data} existing transaction${result.data === 1 ? '' : 's'} updated.`);
            setMatch('');
            router.refresh();
          });
        }}
      >
        <input value={match} onChange={(e) => setMatch(e.target.value)} placeholder="When it contains… e.g. Zelle from Jane" aria-label="Text to match" className={`${input} min-w-48 flex-1`} />
        <CategorySelect categories={categories} value={categoryId} onChange={setCategoryId} label="Category" />
        <button className={buttonClass.primary} disabled={pending || match.trim().length < 2}>Add rule</button>
      </form>
      {note && <p className="mb-2 text-sm text-accent" role="status">{note}</p>}
      {rules.length === 0 ? (
        <p className="text-sm text-muted">No rules yet. They are created when you choose “All from …” while picking a category.</p>
      ) : (
        <>
          <label className="relative mb-1 block">
            <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted" aria-hidden />
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Find a rule by merchant, text or category"
              aria-label="Find a rule"
              className={`${input} w-full py-2.5 pl-9`}
            />
          </label>
          <p className="mb-1 text-xs text-muted" aria-live="polite">
            {query.trim() ? `${shown.length} of ${rules.length} rules` : `${rules.length} rule${rules.length === 1 ? '' : 's'}`}
          </p>
          {shown.length === 0 ? (
            <p className="py-2 text-sm text-muted">No rule matches “{query.trim()}”.</p>
          ) : (
            <ul className="divide-y divide-line">
              {shown.map((r) =>
                editing === r.id ? (
                  <li key={r.id} className="py-2">
                    <RuleEditor
                      rule={r}
                      categories={categories}
                      onDone={(changed) => {
                        setEditing(null);
                        if (changed !== null) {
                          setNote(`Rule saved. ${changed} transaction${changed === 1 ? '' : 's'} filed again.`);
                          router.refresh();
                        }
                      }}
                    />
                  </li>
                ) : (
                  <li key={r.id} className="flex items-center gap-1 py-1 text-sm">
                    <span className="min-w-0 flex-1 break-words py-2">
                      “{r.match}”{r.accountName ? ` on ${r.accountName}` : ''} → {r.emoji} {r.categoryName}
                    </span>
                    <button type="button" aria-label={`Edit rule ${r.match}`} className={`${iconButton} hover:text-accent`} disabled={pending} onClick={() => setEditing(r.id)}>
                      <Pencil className="size-4" aria-hidden />
                    </button>
                    <button type="button" aria-label={`Delete rule ${r.match}`} className={`${iconButton} hover:text-neg`} disabled={pending} onClick={() => void remove(r)}>
                      <Trash2 className="size-4" aria-hidden />
                    </button>
                  </li>
                ),
              )}
            </ul>
          )}
        </>
      )}
    </div>
  );
}

/** Edit one rule in place: the text it looks for and the category it files under. */
function RuleEditor({ rule, categories, onDone }: { rule: RuleRow; categories: CategoryRow[]; onDone: (changed: number | null) => void }) {
  const act = useAction();
  const [match, setMatch] = useState(rule.match);
  const [categoryId, setCategoryId] = useState(rule.categoryId);
  const [pending, start] = useTransition();
  const problem = ruleTextProblem(match);
  return (
    <form
      className="flex flex-wrap items-center gap-2 rounded-xl bg-surface-2 p-2"
      onSubmit={(e) => {
        e.preventDefault();
        if (problem) return;
        start(async () => {
          const done = await act(() => editRule(rule.id, { match, categoryId }));
          if (done.ok) onDone(done.data);
        });
      }}
    >
      <input value={match} onChange={(e) => setMatch(e.target.value)} aria-label="Text to match" className={`${input} min-w-40 flex-1 bg-surface`} autoFocus />
      <CategorySelect categories={categories} value={categoryId} onChange={setCategoryId} label="Category" />
      <span className="flex gap-2">
        <button type="button" className={buttonClass.ghost} onClick={() => onDone(null)} disabled={pending}>
          Cancel
        </button>
        <button className={buttonClass.primary} disabled={pending || problem !== null}>
          {pending ? 'Saving…' : 'Save'}
        </button>
      </span>
      {problem && match.trim() !== '' && <p className="w-full text-xs text-neg">{problem}</p>}
      {rule.accountName && <p className="w-full text-xs text-muted">Only for {rule.accountName}.</p>}
    </form>
  );
}
