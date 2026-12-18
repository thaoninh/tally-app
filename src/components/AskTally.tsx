'use client';

import { offline } from '@/lib/friendly-error';
import { AlertTriangle, Check, RotateCcw, Send, Sparkles, X } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState, useTransition } from 'react';
import { askTally, cancelTallyCards, confirmTallyCard, recentTallyChanges, refineTallyCard, undoTallyChange } from '@/app/actions';
import type { IncomeFrequency } from '@/db/schema';
import { asSentence } from '@/lib/amount-limit';
import { canRetry } from '@/lib/assistant/retry';
import { money } from '@/lib/format';
import { toCents } from '@/lib/manual-entry';
import type { Card, Choices, Proposal } from '@/server/assistant';
import type { RecentChange } from '@/server/assistant';
import type { AskAnswer } from '@/server/agent/ask';
import { AiText } from './AiText';
import { AgentPanel } from './agent/Panels';
import { buttonClass } from './ui';

const field = 'w-full rounded-xl border border-line bg-surface-2 px-3 py-2.5 text-base outline-none focus:border-accent sm:text-sm';

const EXAMPLES = [
  'What’s my net worth?',
  'How much did I spend this month?',
  'Income of $400 on November 20',
  'Put the Costco charge on Dec 2 under Groceries',
  'I cancelled Hulu',
];

/**
 * Opens Ask Tally, always as the Sparkles icon with a label: an item in the laptop sidebar, or a tab
 * in the phone's bottom bar (QA 2026-12-17: a round button floating over the page covered amounts,
 * “Details” and “See all”; being part of the bar, it never sits on top of a page).
 */
export function AskTallyButton({ variant }: { variant: 'sidebar' | 'tab' }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      {variant === 'sidebar' ? (
        <button
          type="button"
          onClick={() => setOpen(true)}
          className="flex items-center gap-3 rounded-xl px-3 py-2.5 text-left text-sm font-medium text-muted transition hover:bg-surface-2 hover:text-ink"
        >
          <Sparkles className="size-5 text-accent" aria-hidden />
          Ask Tally
        </button>
      ) : (
        <button
          type="button"
          onClick={() => setOpen(true)}
          aria-label="Ask Tally"
          aria-haspopup="dialog"
          className="flex min-h-11 flex-col items-center gap-0.5 py-2 text-[10px] font-medium text-muted transition hover:text-ink sm:text-[11px]"
        >
          <span className="rounded-full px-3 py-0.5">
            <Sparkles className="size-6 text-accent" aria-hidden />
          </span>
          Ask
        </button>
      )}
      {open && <AskTallySheet onClose={() => setOpen(false)} />}
    </>
  );
}

export type Shown = { card: Card; state: 'open' | 'done' | 'cancelled' | 'undone'; result?: string; canUndo?: boolean };

/** One thing asked in the sheet: its answer (a question) and/or its cards (a change). */
type Turn = { key: string; question: string; answer: AskAnswer | null; cards: Shown[] };

export function AskTallySheet({ onClose }: { onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const [text, setText] = useState('');
  const [turns, setTurns] = useState<Turn[]>([]);
  const [error, setError] = useState<string | null>(null);
  /** The words that failed, kept for Try again (QA 2026-12-18). */
  const [failed, setFailed] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const turnsRef = useRef(turns);
  turnsRef.current = turns;

  useEffect(() => {
    const dialog = ref.current;
    if (dialog && !dialog.open) dialog.showModal();
  }, []);

  const close = () => {
    const open = turnsRef.current.flatMap((t) => t.cards).filter((c) => c.state === 'open' && 'proposal' in c.card).map((c) => c.card.requestId);
    if (open.length) void cancelTallyCards(open);
    onClose();
  };

  const send = (sentence = text) =>
    start(async () => {
      if (!sentence.trim()) return;
      setError(null);
      setFailed(null);
      const result = await askTally(sentence).catch(offline);
      if (!result.ok) {
        // The words stay in the box; nothing was changed.
        setFailed(sentence);
        return setError(result.error);
      }
      setText('');
      const turn: Turn = { key: `t${Date.now()}`, question: sentence.trim(), answer: result.data.answer, cards: result.data.cards.map((card) => ({ card, state: 'open' as const })) };
      setTurns((list) => [turn, ...list.map((t) => ({ ...t, cards: t.cards.filter((c) => c.state !== 'cancelled') }))]);
    });

  const update = (requestId: number, next: Partial<Shown>) =>
    setTurns((list) => list.map((t) => ({ ...t, cards: t.cards.map((c) => (c.card.requestId === requestId ? { ...c, ...next } : c)) })));

  return (
    <dialog
      ref={ref}
      onClose={close}
      onClick={(e) => e.target === ref.current && close()}
      aria-label="Ask Tally"
      className="sheet m-0 mt-auto max-h-[92dvh] w-full max-w-none overflow-hidden rounded-t-3xl bg-surface p-0 text-ink sm:m-auto sm:max-w-lg sm:rounded-3xl"
    >
      <div className="flex max-h-[92dvh] flex-col">
        <div className="flex items-start gap-3 border-b border-line p-5">
          <Sparkles className="mt-0.5 size-5 shrink-0 text-accent" aria-hidden />
          <div className="min-w-0 flex-1">
            <h2 className="text-lg font-semibold">Ask Tally</h2>
            <p className="text-sm text-muted">Ask about your money, or say what to add or change. Nothing is saved until you confirm.</p>
          </div>
          <button type="button" onClick={close} aria-label="Close" className="-mr-2 -mt-1 rounded-lg p-2 text-muted hover:bg-surface-2">
            <X className="size-5" />
          </button>
        </div>
        {/* A link in an answer opens its page: close the sheet so the page shows. */}
        <div className="flex-1 space-y-3 overflow-y-auto p-5" onClickCapture={(e) => (e.target as HTMLElement).closest('a[href]') && close()}>
          {turns.length === 0 && !pending && (
            <div className="space-y-2">
              <p className="text-xs font-medium uppercase tracking-wide text-muted">Try</p>
              <div className="flex flex-wrap gap-2">
                {EXAMPLES.map((e) => (
                  <button key={e} type="button" onClick={() => setText(e)} className="min-h-11 rounded-full border border-line px-3 py-1.5 text-left text-sm hover:bg-surface-2">
                    {e}
                  </button>
                ))}
              </div>
            </div>
          )}
          {pending && <p className="text-sm text-muted">Reading… this can take up to half a minute.</p>}
          {turns.map((turn) => (
            <section key={turn.key} className="space-y-3" aria-label={turn.question}>
              <p className="ml-auto w-fit max-w-[85%] whitespace-pre-wrap break-words rounded-2xl rounded-br-md bg-accent px-4 py-2 text-sm text-accent-ink">{turn.question}</p>
              {turn.answer && (
                <div>
                  {turn.answer.text && <AiText text={turn.answer.text} plain className="text-[15px]" />}
                  {turn.answer.panels.map((p, i) => (
                    <AgentPanel key={`${p.type}${i}`} panel={p} />
                  ))}
                  {turn.answer.note && <p className="mt-2 text-xs text-muted">{turn.answer.note}</p>}
                </div>
              )}
              {turn.cards.map((shown) => (
                <TallyCard key={shown.card.requestId} shown={shown} onChange={(next) => update(shown.card.requestId, next)} />
              ))}
            </section>
          ))}
          <RecentChanges />
        </div>
        <form
          className="pb-safe-pad space-y-2 border-t border-line p-4"
          onSubmit={(e) => {
            e.preventDefault();
            send();
          }}
        >
          {error && (
            <div className="flex items-start gap-2" role="alert">
              <p className="flex-1 text-sm text-neg">{error}</p>
              {failed && canRetry(error) && (
                <button type="button" onClick={() => send(failed)} disabled={pending} className={`${buttonClass.secondary} min-h-11 shrink-0`}>
                  <RotateCcw className="size-4" aria-hidden /> Try again
                </button>
              )}
            </div>
          )}
          <div className="flex items-end gap-2">
            <textarea
              value={text}
              onChange={(e) => setText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  send();
                }
              }}
              rows={2}
              maxLength={500}
              enterKeyHint="send"
              placeholder="What’s my net worth? · Income of $400 on Nov 20"
              aria-label="Ask a question or say what to change"
              className={`${field} resize-none`}
              autoFocus
            />
            <button className={`${buttonClass.primary} size-11 shrink-0 px-0`} disabled={pending || !text.trim()} aria-label="Send">
              <Send className="size-4" aria-hidden />
            </button>
          </div>
        </form>
      </div>
    </dialog>
  );
}

/* ---------- One card ---------- */

type FormState = {
  kind: 'income' | 'expense' | null;
  amount: string;
  date: string;
  description: string;
  accountId: string;
  categoryId: string;
  frequency: string;
};

function formOf(p: Proposal): FormState {
  const f = p.form ?? {};
  return {
    kind: f.kind ?? null,
    amount: f.amountCents ? (f.amountCents / 100).toFixed(2) : '',
    date: f.date ?? '',
    description: f.description ?? '',
    accountId: f.account?.selected === null || f.account?.selected === undefined ? '' : String(f.account.selected),
    categoryId: f.category?.selected === null || f.category?.selected === undefined ? '' : String(f.category.selected),
    frequency: f.frequency?.selected ?? '',
  };
}

/** What the card's fields say, as the server takes it. Only fields the card shows are sent. */
function choicesOf(p: Proposal, form: FormState, exclude: Set<string>): Choices | string {
  const f = p.form;
  const out: Choices = {};
  if (p.targets) {
    if (p.targets.multiple) out.exclude = [...exclude];
    else if (p.targets.selected.length) out.targets = p.targets.selected;
  }
  if (!f) return out;
  if (f.kindEditable && form.kind) out.kind = form.kind;
  if (f.amountCents !== undefined) {
    const cents = toCents(form.amount);
    if (cents === null || cents <= 0) return 'Enter the amount';
    out.amountCents = cents;
  }
  if (f.date !== undefined) {
    if (!form.date) return 'Pick the date';
    out.date = form.date;
  }
  if (f.description !== undefined) {
    if (!form.description.trim()) return `Fill in the ${(f.descriptionLabel ?? 'description').toLowerCase()}`;
    out.description = form.description.trim();
  }
  if (f.account) {
    if (form.accountId === '') return 'Pick the account';
    out.accountId = Number(form.accountId);
  }
  if (f.category) out.categoryId = form.categoryId === '' ? null : Number(form.categoryId);
  if (f.frequency && form.frequency) out.frequency = form.frequency as IncomeFrequency;
  return out;
}

/** One Ask Tally card; also shown inside the Tally agent's chat. */
export function TallyCard({ shown, onChange }: { shown: Shown; onChange: (next: Partial<Shown>) => void }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const { card } = shown;
  const proposal = 'proposal' in card ? card.proposal : null;
  const [form, setForm] = useState<FormState>(() => (proposal ? formOf(proposal) : formOf({} as Proposal)));
  const [exclude, setExclude] = useState<Set<string>>(new Set());

  if ('reply' in card) {
    return (
      <div className="rounded-2xl bg-surface-2 p-4 text-sm">
        <p>{card.reply.text}</p>
        {card.reply.href && (
          <Link href={card.reply.href} className="mt-2 inline-block font-medium text-accent">
            {card.reply.linkLabel ?? 'Open'}
          </Link>
        )}
      </div>
    );
  }
  const p = card.proposal;

  if (shown.state !== 'open') {
    return (
      <div className="flex items-start gap-3 rounded-2xl border border-line p-4 text-sm">
        {shown.state === 'done' ? (
          <Check className="mt-0.5 size-4 shrink-0 text-pos" aria-hidden />
        ) : shown.state === 'undone' ? (
          <RotateCcw className="mt-0.5 size-4 shrink-0 text-muted" aria-hidden />
        ) : (
          <X className="mt-0.5 size-4 shrink-0 text-muted" aria-hidden />
        )}
        <p className="min-w-0 flex-1">{shown.state === 'cancelled' ? 'Cancelled.' : shown.result}</p>
        {shown.state === 'done' && shown.canUndo && (
          <button
            type="button"
            disabled={pending}
            className={buttonClass.ghost}
            onClick={() =>
              start(async () => {
                const r = await undoTallyChange(card.requestId).catch(offline);
                if (!r.ok) return setError(r.error);
                router.refresh();
                onChange({ state: 'undone', result: r.data });
              })
            }
          >
            <RotateCcw className="size-4" aria-hidden /> Undo
          </button>
        )}
        {error && <p className="text-sm text-neg">{error}</p>}
      </div>
    );
  }

  /** Works the card out again on the server, keeping what was typed. */
  const refine = (choices: Choices) =>
    start(async () => {
      setError(null);
      const r = await refineTallyCard(card.requestId, choices).catch(offline);
      if (!r.ok) return setError(r.error);
      onChange({ card: r.data });
      if ('proposal' in r.data) setForm(formOf(r.data.proposal));
    });

  const confirm = () =>
    start(async () => {
      setError(null);
      const choices = choicesOf(p, form, exclude);
      if (typeof choices === 'string') return setError(choices);
      const r = await confirmTallyCard(card.requestId, choices).catch(offline);
      if (!r.ok) return setError(r.error);
      router.refresh();
      onChange({ state: 'done', result: r.data.result, canUndo: r.data.canUndo });
    });

  const cancel = () => {
    void cancelTallyCards([card.requestId]);
    onChange({ state: 'cancelled' });
  };

  const f = p.form;
  const groups = f?.category ? (f.category.byKind && form.kind ? f.category.byKind[form.kind] : f.category.groups) : [];
  const set = (patch: Partial<FormState>) => setForm((s) => ({ ...s, ...patch }));
  const needsPick = p.targets && !p.targets.multiple && p.targets.selected.length === 0;

  return (
    <div className={`rounded-2xl border p-4 ${p.danger ? 'border-neg/40' : 'border-line'}`}>
      <p className="font-semibold">{p.title}</p>
      {p.lines.length > 0 && (
        <dl className="mt-2 space-y-1.5 text-sm">
          {p.lines.map((l, i) => (
            <div key={i} className="flex flex-wrap gap-x-2">
              <dt className="text-muted">{l.label}</dt>
              <dd className={`min-w-0 font-medium ${l.tone === 'pos' ? 'text-pos' : ''}`}>
                {l.before !== undefined && (
                  <>
                    <span className="text-muted line-through">{l.before}</span> →{' '}
                  </>
                )}
                {l.value}
              </dd>
            </div>
          ))}
        </dl>
      )}

      {p.targets && (
        <fieldset className="mt-3 space-y-1" disabled={pending}>
          <legend className="mb-1 text-xs font-medium text-muted">{p.targets.multiple ? 'Untick any to leave alone' : 'Which one?'}</legend>
          {p.targets.options.map((o) => {
            const checked = p.targets!.multiple ? !exclude.has(o.key) : p.targets!.selected.includes(o.key);
            return (
              <label key={o.key} className="flex min-h-11 cursor-pointer items-center gap-3 rounded-xl px-2 py-1.5 hover:bg-surface-2">
                <input
                  type={p.targets!.multiple ? 'checkbox' : 'radio'}
                  name={`target-${card.requestId}`}
                  checked={checked}
                  onChange={() => {
                    // Keep a category the person already picked on the card (it's worked out again otherwise).
                    const picked = f?.category && form.categoryId !== '' && Number(form.categoryId) !== f.category.selected ? { categoryId: Number(form.categoryId) } : {};
                    if (!p.targets!.multiple) return refine({ targets: [o.key], ...picked });
                    setExclude((s) => {
                      const next = new Set(s);
                      if (next.has(o.key)) next.delete(o.key);
                      else next.add(o.key);
                      return next;
                    });
                  }}
                  className="size-4 accent-[var(--color-accent)]"
                />
                <span className="min-w-0 flex-1">
                  <span className="block break-words text-sm font-medium">{o.label}</span>
                  <span className="block text-xs text-muted">{o.detail}</span>
                </span>
                {o.amountCents !== undefined && (
                  <span className={`num text-sm ${o.amountCents > 0 ? 'text-pos' : ''}`}>
                    {o.amountCents > 0 ? '+' : ''}
                    {money(o.amountCents)}
                  </span>
                )}
              </label>
            );
          })}
          {p.targets.hidden ? <p className="px-2 text-xs text-muted">and {p.targets.hidden} more, all included</p> : null}
        </fieldset>
      )}

      {f && (
        <div className="mt-3 space-y-3">
          {f.kindEditable && (
            <div role="radiogroup" aria-label="Money in or out" className="grid grid-cols-2 gap-1 rounded-xl bg-surface-2 p-1">
              {(['income', 'expense'] as const).map((k) => (
                <button
                  key={k}
                  type="button"
                  role="radio"
                  aria-checked={form.kind === k}
                  disabled={pending}
                  onClick={() => {
                    if (form.kind === k) return;
                    // The account and category defaults differ for money in and out: ask again.
                    const c = choicesOf(p, { ...form, kind: k }, exclude);
                    const keep = typeof c === 'string' ? { kind: k } : { ...c, kind: k, accountId: undefined, categoryId: undefined };
                    refine(keep);
                  }}
                  className={`min-h-11 rounded-lg text-sm font-semibold transition ${
                    form.kind === k ? (k === 'income' ? 'bg-surface text-pos shadow-sm' : 'bg-surface text-neg shadow-sm') : 'text-muted'
                  }`}
                >
                  {k === 'income' ? 'Money in' : 'Money out'}
                </button>
              ))}
            </div>
          )}
          {(f.amountCents !== undefined || f.date !== undefined) && (
            <div className="grid grid-cols-2 gap-3">
              {f.amountCents !== undefined && (
                <Labeled label="Amount">
                  <input inputMode="decimal" value={form.amount} onChange={(e) => set({ amount: e.target.value })} placeholder="400.00" className={field} />
                </Labeled>
              )}
              {f.date !== undefined && (
                <Labeled label={f.dateLabel ?? 'Date'}>
                  <input type="date" value={form.date} onChange={(e) => set({ date: e.target.value })} className={field} />
                </Labeled>
              )}
            </div>
          )}
          {f.description !== undefined && (
            <Labeled label={f.descriptionLabel ?? 'Description'}>
              <input value={form.description} onChange={(e) => set({ description: e.target.value })} maxLength={120} className={field} />
            </Labeled>
          )}
          {f.frequency && (
            <Labeled label="How often">
              <select value={form.frequency} onChange={(e) => set({ frequency: e.target.value })} className={field}>
                <option value="">Pick one</option>
                {f.frequency.options.map((o) => (
                  <option key={o.value} value={o.value}>
                    {o.label}
                  </option>
                ))}
              </select>
            </Labeled>
          )}
          {f.account && (
            <Labeled label={form.kind === 'income' ? 'Deposited into' : form.kind === 'expense' ? 'Paid from' : 'Account'}>
              <select value={form.accountId} onChange={(e) => set({ accountId: e.target.value })} className={field}>
                {form.accountId === '' && <option value="">Pick one</option>}
                {f.account.options.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.label}
                  </option>
                ))}
              </select>
            </Labeled>
          )}
          {f.category && (
            <Labeled label="Category">
              <select value={form.categoryId} onChange={(e) => set({ categoryId: e.target.value })} className={field}>
                <option value="">{f.account ? 'No category yet' : 'Pick one'}</option>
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
          )}
        </div>
      )}

      {p.warnings.length > 0 && (
        <ul className="mt-3 space-y-1.5">
          {p.warnings.map((w) => (
            <li key={w} className="flex gap-2 rounded-xl bg-warn-soft px-3 py-2 text-xs text-warn">
              <AlertTriangle className="mt-px size-3.5 shrink-0" aria-hidden />
              {w}
            </li>
          ))}
        </ul>
      )}
      {!p.ready && p.missing && <p className="mt-3 text-xs text-muted">{asSentence(p.missing)}</p>}
      {error && (
        <p className="mt-3 text-sm text-neg" role="alert">
          {error}
        </p>
      )}
      <div className="mt-4 flex justify-end gap-2">
        <button type="button" className={buttonClass.ghost} onClick={cancel} disabled={pending}>
          Cancel
        </button>
        <button type="button" className={p.danger ? buttonClass.dangerFilled : buttonClass.primary} onClick={confirm} disabled={pending || needsPick}>
          {pending ? 'Working…' : p.confirmLabel}
        </button>
      </div>
    </div>
  );
}

function Labeled({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="block">
      <span className="mb-1 block text-sm font-medium">{label}</span>
      {children}
    </label>
  );
}

/** The last few changes made here, with Undo; closed until opened. */
function RecentChanges() {
  const router = useRouter();
  const [list, setList] = useState<RecentChange[] | null>(null);
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const load = () => void recentTallyChanges().then((r) => (r.ok ? setList(r.data) : setError(r.error)));
  return (
    <details className="group pt-2" onToggle={(e) => (e.currentTarget.open && !list ? load() : undefined)}>
      <summary className="cursor-pointer list-none text-xs font-medium text-muted [&::-webkit-details-marker]:hidden">
        Recent changes <span className="group-open:hidden">▾</span>
        <span className="hidden group-open:inline">▴</span>
      </summary>
      <div className="mt-2 space-y-2">
        {error && <p className="text-sm text-neg">{error}</p>}
        {list === null && !error && <p className="text-sm text-muted">Loading…</p>}
        {list?.length === 0 && <p className="text-sm text-muted">Nothing yet.</p>}
        {list?.map((c) => (
          <div key={c.id} className="flex items-start gap-3 rounded-xl bg-surface-2 px-3 py-2 text-sm">
            <div className="min-w-0 flex-1">
              <p className={c.undone ? 'text-muted line-through' : ''}>{c.result}</p>
              <p className="truncate text-xs text-muted">“{c.text}”</p>
            </div>
            {c.canUndo && (
              <button
                type="button"
                disabled={pending}
                className={buttonClass.ghost}
                onClick={() =>
                  start(async () => {
                    const r = await undoTallyChange(c.id).catch(offline);
                    if (!r.ok) return setError(r.error);
                    router.refresh();
                    load();
                  })
                }
              >
                <RotateCcw className="size-4" aria-hidden /> Undo
              </button>
            )}
          </div>
        ))}
      </div>
    </details>
  );
}
