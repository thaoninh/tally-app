'use client';

import { offline } from '@/lib/friendly-error';
import { Plus, Trash2 } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import { resetCardBenefits, saveCardBenefits } from '@/app/actions';
import { buttonClass } from '@/components/ui';
import { keyFrom, type CardProductData } from '@/lib/card-product-data';
import { useConfirm } from './Feedback';

type Benefit = CardProductData['benefits'][number];
type Earn = CardProductData['earn'][number];
type Change = NonNullable<CardProductData['changes']>[number];

const input = 'mt-1 block min-h-11 w-full rounded-lg border border-line bg-surface px-3 text-sm text-ink';
const label = 'block text-xs text-muted';

/** A dollar amount typed by a person → cents (blank = not set). */
const centsOf = (text: string) => (text.trim() === '' ? undefined : Math.round(Number(text) * 100));
const dollarsOf = (cents: number | undefined) => (cents === undefined ? '' : String(cents / 100));
const numberOf = (text: string) => (text.trim() === '' ? undefined : Number(text));
const lines = (text: string) => text.split('\n').map((l) => l.trim()).filter(Boolean);

function Field({ name, children, hint }: { name: string; children: React.ReactNode; hint?: string }) {
  return (
    <label className={label}>
      {name}
      {children}
      {hint && <span className="mt-0.5 block text-[11px]">{hint}</span>}
    </label>
  );
}

/** Every value of a card's benefits, editable; saved as the household's own copy of the card. */
export function CardProductEditor({ initial, canReset, resetLabel }: { initial: CardProductData; canReset: boolean; resetLabel: string }) {
  const router = useRouter();
  const [card, setCard] = useState<CardProductData>(initial);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [pending, start] = useTransition();
  const confirm = useConfirm();

  const set = (patch: Partial<CardProductData>) => {
    setSaved(false);
    setCard((c) => ({ ...c, ...patch }));
  };
  const setBenefit = (i: number, patch: Partial<Benefit>) =>
    set({ benefits: card.benefits.map((b, j) => (j === i ? clean({ ...b, ...patch }) : b)) });
  const setEarn = (i: number, patch: Partial<Earn>) => set({ earn: card.earn.map((e, j) => (j === i ? clean({ ...e, ...patch }) : e)) });
  const setChange = (i: number, patch: Partial<Change>) => set({ changes: (card.changes ?? []).map((c, j) => (j === i ? { ...c, ...patch } : c)) });

  const save = () =>
    start(async () => {
      setError(null);
      // A new benefit gets its key from its name, unique on the card.
      const used = new Set(card.benefits.filter((b) => !b.key.startsWith('new_')).map((b) => b.key));
      const benefits = card.benefits.map((b) => {
        if (!b.key.startsWith('new_')) return b;
        let key = keyFrom(b.name);
        for (let n = 2; used.has(key); n += 1) key = `${keyFrom(b.name).slice(0, 36)}_${n}`;
        used.add(key);
        return { ...b, key };
      });
      const result = await saveCardBenefits({ ...card, benefits, changes: card.changes?.length ? card.changes : undefined }).catch(offline);
      if (!result.ok) setError(result.error);
      else {
        setCard((c) => ({ ...c, benefits }));
        setSaved(true);
        router.refresh();
      }
    });
  const reset = async () => {
    const ok = await confirm({
      title: `${resetLabel}?`,
      body: `Your own changes to ${card.name} are thrown away and its benefits come from that list again.`,
      confirmLabel: resetLabel,
      danger: true,
    });
    if (!ok) return;
    start(async () => {
      const result = await resetCardBenefits(card.key).catch(offline);
      if (!result.ok) setError(result.error);
      else router.push('/accounts/cards');
    });
  };

  return (
    <div className="space-y-4 text-sm" data-testid="card-editor">
      <section className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <Field name="Card name">
          <input className={input} value={card.name} onChange={(e) => set({ name: e.target.value })} />
        </Field>
        <Field name="Bank">
          <input className={input} value={card.issuer} onChange={(e) => set({ issuer: e.target.value })} />
        </Field>
        <Field name="Annual fee ($)">
          <input className={input} type="number" min={0} step="0.01" inputMode="decimal" value={dollarsOf(card.annualFeeCents)} onChange={(e) => set({ annualFeeCents: centsOf(e.target.value) ?? 0 })} />
        </Field>
        <Field name={`Value of one ${card.pointsLabel.replace(/s$/, '')} (¢)`}>
          <input className={input} type="number" min={0.1} step="0.1" inputMode="decimal" value={card.pointCents} onChange={(e) => set({ pointCents: Number(e.target.value) })} />
        </Field>
        <Field name="Rewards are called">
          <input className={input} value={card.pointsLabel} onChange={(e) => set({ pointsLabel: e.target.value })} />
        </Field>
        <Field name="Rate on everything else (× per $1)">
          <input className={input} type="number" min={0} step="0.5" inputMode="decimal" value={card.baseRate} onChange={(e) => set({ baseRate: Number(e.target.value) })} />
        </Field>
        <Field name="Finds the card by its name" hint="Words in the card’s name at the bank, separated by |">
          <input className={input} value={card.nameMatch} onChange={(e) => set({ nameMatch: e.target.value })} />
        </Field>
        <Field name="Finds the bank" hint="The bank’s name as your bank connection shows it">
          <input className={input} value={card.institution} onChange={(e) => set({ institution: e.target.value })} />
        </Field>
      </section>

      <section>
        <h2 className="font-semibold">Benefits</h2>
        <ul className="mt-2 space-y-2">
          {card.benefits.map((b, i) => (
            <li key={`${b.key}-${i}`}>
              <details className="rounded-xl border border-line p-3" open={b.key.startsWith('new_')}>
                <summary className="cursor-pointer font-medium">
                  {b.name || 'New benefit'} <span className="text-xs font-normal text-muted">· {dollarsOf(b.yearlyCents) ? `$${dollarsOf(b.yearlyCents)} a year` : 'no value'}</span>
                </summary>
                <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <Field name="Name">
                    <input className={input} value={b.name} onChange={(e) => setBenefit(i, { name: e.target.value })} />
                  </Field>
                  <Field name="Worth per year ($)" hint="Monthly credits: 12 × the monthly amount">
                    <input className={input} type="number" min={0} step="0.01" inputMode="decimal" value={dollarsOf(b.yearlyCents)} onChange={(e) => setBenefit(i, { yearlyCents: centsOf(e.target.value) ?? 0 })} />
                  </Field>
                  <Field name="Most counted in 12 months ($)" hint="Blank = the yearly value">
                    <input className={input} type="number" min={0} step="0.01" inputMode="decimal" value={dollarsOf(b.capCents)} onChange={(e) => setBenefit(i, { capCents: centsOf(e.target.value) })} />
                  </Field>
                  <Field name="Points each anniversary" hint="Only for points or miles posted each year">
                    <input className={input} type="number" min={0} step="1" inputMode="numeric" value={b.anniversaryPoints ?? ''} onChange={(e) => setBenefit(i, { anniversaryPoints: numberOf(e.target.value) || undefined })} />
                  </Field>
                  <Field name="Found in transactions by" hint="Words on the statement credit, separated by |. Blank if it never shows up.">
                    <input className={input} value={b.match ?? ''} onChange={(e) => setBenefit(i, { match: e.target.value.trim() ? e.target.value : undefined })} />
                  </Field>
                  <Field name="Monthly credit used at checkout" hint="Words on the charges that use it (e.g. doordash). Each month with one counts a twelfth of the yearly value. Blank if not monthly.">
                    <input className={input} value={b.monthlyUse ?? ''} onChange={(e) => setBenefit(i, { monthlyUse: e.target.value.trim() ? e.target.value : undefined })} />
                  </Field>
                  <Field name="Ends on">
                    <input className={input} type="date" value={b.until ?? ''} onChange={(e) => setBenefit(i, { until: e.target.value || undefined })} />
                  </Field>
                  <Field name="Unused credit is lost">
                    <select className={input} value={b.period ?? ''} onChange={(e) => setBenefit(i, { period: (e.target.value || undefined) as Benefit['period'] })}>
                      <option value="">Monthly, or never</option>
                      <option value="anniversary">Each card anniversary</option>
                      <option value="calendar">Each Jan 1</option>
                      <option value="half">Jun 30 and Dec 31</option>
                    </select>
                  </Field>
                  <Field name="How it resets">
                    <input className={input} value={b.resets} onChange={(e) => setBenefit(i, { resets: e.target.value })} />
                  </Field>
                  <label className="flex min-h-11 items-center gap-2 text-xs">
                    <input type="checkbox" checked={Boolean(b.toggle)} onChange={(e) => setBenefit(i, { toggle: e.target.checked || undefined })} className="size-5" />
                    Leaves no transaction: ask “I use this”
                  </label>
                  <label className="flex min-h-11 items-center gap-2 text-xs">
                    <input type="checkbox" checked={Boolean(b.activate)} onChange={(e) => setBenefit(i, { activate: e.target.checked || undefined })} className="size-5" />
                    Has to be turned on first
                  </label>
                  <Field name="How to use it">
                    <textarea className={`${input} min-h-20 py-2`} value={b.how} onChange={(e) => setBenefit(i, { how: e.target.value })} />
                  </Field>
                </div>
                <button type="button" onClick={() => set({ benefits: card.benefits.filter((_, j) => j !== i) })} className={`${buttonClass.danger} mt-3`}>
                  <Trash2 className="size-4" aria-hidden /> Remove benefit
                </button>
              </details>
            </li>
          ))}
        </ul>
        <button
          type="button"
          className={`${buttonClass.secondary} mt-2`}
          onClick={() => set({ benefits: [...card.benefits, { key: `new_${card.benefits.length}`, name: '', yearlyCents: 0, resets: 'Each year', how: 'See the card’s benefits page.' }] })}
        >
          <Plus className="size-4" aria-hidden /> Add a benefit
        </button>
      </section>

      <details className="rounded-xl border border-line p-3">
        <summary className="cursor-pointer font-semibold">Earning rates</summary>
        <ul className="mt-2 space-y-3">
          {card.earn.map((e, i) => (
            <li key={i} className="grid grid-cols-1 gap-2 border-b border-line pb-3 sm:grid-cols-2">
              <Field name="What earns it">
                <input className={input} value={e.label} onChange={(ev) => setEarn(i, { label: ev.target.value })} />
              </Field>
              <Field name="× per $1">
                <input className={input} type="number" min={0} step="0.5" inputMode="decimal" value={e.rate} onChange={(ev) => setEarn(i, { rate: Number(ev.target.value) })} />
              </Field>
              <Field name="Tally categories" hint="Separated by commas">
                <input className={input} value={(e.categories ?? []).join(', ')} onChange={(ev) => setEarn(i, { categories: ev.target.value.split(',').map((c) => c.trim()).filter(Boolean) })} />
              </Field>
              <Field name="Merchant words" hint="Separated by |">
                <input className={input} value={e.text ?? ''} onChange={(ev) => setEarn(i, { text: ev.target.value.trim() ? ev.target.value : undefined })} />
              </Field>
              <Field name="Only on the first ($ a year)" hint="Blank = no limit">
                <input className={input} type="number" min={0} step="1" inputMode="decimal" value={dollarsOf(e.capSpendCents)} onChange={(ev) => setEarn(i, { capSpendCents: centsOf(ev.target.value) })} />
              </Field>
              <button type="button" onClick={() => set({ earn: card.earn.filter((_, j) => j !== i) })} className={`${buttonClass.danger} self-end`}>
                <Trash2 className="size-4" aria-hidden /> Remove
              </button>
            </li>
          ))}
        </ul>
        <button type="button" className={`${buttonClass.secondary} mt-2`} onClick={() => set({ earn: [...card.earn, { label: '', rate: 2, categories: [] }] })}>
          <Plus className="size-4" aria-hidden /> Add an earning rate
        </button>
      </details>

      <details className="rounded-xl border border-line p-3">
        <summary className="cursor-pointer font-semibold">Announced changes</summary>
        <p className="mt-1 text-xs text-muted">Tally warns 60 and 14 days before each one.</p>
        <ul className="mt-2 space-y-3">
          {(card.changes ?? []).map((c, i) => (
            <li key={i} className="grid grid-cols-1 gap-2 border-b border-line pb-3 sm:grid-cols-2">
              <Field name="On">
                <input className={input} type="date" value={c.on} onChange={(e) => setChange(i, { on: e.target.value })} />
              </Field>
              <Field name="What changes">
                <input className={input} value={c.what} onChange={(e) => setChange(i, { what: e.target.value })} />
              </Field>
              <Field name="What to do before then">
                <input className={input} value={c.watchOut} onChange={(e) => setChange(i, { watchOut: e.target.value })} />
              </Field>
              <button type="button" onClick={() => set({ changes: (card.changes ?? []).filter((_, j) => j !== i) })} className={`${buttonClass.danger} self-end`}>
                <Trash2 className="size-4" aria-hidden /> Remove
              </button>
            </li>
          ))}
        </ul>
        <button
          type="button"
          className={`${buttonClass.secondary} mt-2`}
          onClick={() => set({ changes: [...(card.changes ?? []), { key: `change-${Date.now() % 1_000_000}`, on: '', what: '', watchOut: '' }] })}
        >
          <Plus className="size-4" aria-hidden /> Add a change
        </button>
      </details>

      <details className="rounded-xl border border-line p-3">
        <summary className="cursor-pointer font-semibold">Also included, and sources</summary>
        <div className="mt-2 grid grid-cols-1 gap-3">
          <Field name="Also included (one per line)">
            <textarea className={`${input} min-h-24 py-2`} value={card.alsoIncluded.join('\n')} onChange={(e) => set({ alsoIncluded: lines(e.target.value) })} />
          </Field>
          <Field name="Where this comes from (one web address per line)">
            <textarea className={`${input} min-h-20 py-2`} value={card.sources.join('\n')} onChange={(e) => set({ sources: lines(e.target.value) })} />
          </Field>
          <Field name="Checked on">
            <input className={input} type="date" value={card.checkedOn} onChange={(e) => set({ checkedOn: e.target.value })} />
          </Field>
        </div>
      </details>

      <div className="sticky bottom-2 flex flex-wrap items-center gap-2 rounded-xl border border-line bg-surface p-3 shadow-sm">
        <button type="button" onClick={save} disabled={pending} className={buttonClass.primary}>
          Save benefits
        </button>
        {canReset && (
          <button type="button" onClick={reset} disabled={pending} className={buttonClass.ghost}>
            {resetLabel}
          </button>
        )}
        {saved && <span className="text-xs text-pos">Saved</span>}
        {error && <span className="w-full text-xs text-neg">{error}</span>}
      </div>
    </div>
  );
}

/** Drops fields set to undefined, so a cleared value isn't saved as one. */
function clean<T extends object>(o: T): T {
  return Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as T;
}
