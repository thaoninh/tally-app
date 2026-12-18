'use client';

import { offline } from '@/lib/friendly-error';
import { Camera, Plus, Trash2 } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useMemo, useRef, useState, useTransition } from 'react';
import { findReceiptMatches, keepLookingForReceipt, linkReceipt, readReceipt, readReceiptText, removeReceipt, saveReceiptItems } from '@/app/actions';
import { money, shortDate } from '@/lib/format';
import { splitByCategory } from '@/lib/receipt';
import type { ReceiptDraft, ReceiptMatch, ReceiptRow } from '@/server/receipts';
import { ConfirmDialog } from './ConfirmDialog';
import { buttonClass } from './ui';

export type CategoryOption = { id: number; label: string; emoji: string; color: string };
export type PresetTransaction = { id: number; date: string; amountCents: number; name: string; accountName: string };

const field = 'w-full rounded-lg border border-line bg-surface-2 px-3 py-2.5 text-base outline-none focus:border-accent sm:text-sm';
const MAX_UPLOAD_EDGE = 2000;

type Line = { key: number; description: string; amount: string; categoryId: number | null };

const toCents = (v: string): number | null => {
  const clean = v.replace(/[$,\s]/g, '');
  if (!/^-?\d+(\.\d{0,2})?$/.test(clean)) return null;
  const [whole, frac = ''] = clean.replace('-', '').split('.');
  const cents = Number(whole) * 100 + Number(frac.padEnd(2, '0'));
  return clean.startsWith('-') ? -cents : cents;
};
const toText = (cents: number) => (cents / 100).toFixed(2);

/** A photo made smaller in the browser before it's sent to Gemini (keeps uploads under the limit). */
async function shrink(file: File): Promise<File> {
  if (!file.type.startsWith('image/') || file.type === 'image/heic' || file.type === 'image/heif') return file;
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const i = new Image();
      i.onload = () => resolve(i);
      i.onerror = reject;
      i.src = url;
    });
    const scale = Math.min(1, MAX_UPLOAD_EDGE / Math.max(img.naturalWidth, img.naturalHeight));
    if (scale === 1 && file.size < 2_500_000) return file;
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(img.naturalWidth * scale);
    canvas.height = Math.round(img.naturalHeight * scale);
    canvas.getContext('2d')!.drawImage(img, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.85));
    return blob ? new File([blob], file.name.replace(/\.\w+$/, '.jpg'), { type: 'image/jpeg' }) : file;
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** Reads a receipt photo's text in the browser (free, no AI key). The photo never leaves the phone. */
async function readInBrowser(file: File, onProgress: (pct: number) => void): Promise<string> {
  const { createWorker } = await import('tesseract.js');
  const worker = await createWorker('eng', 1, {
    logger: (m: { status: string; progress: number }) => {
      if (m.status === 'recognizing text') onProgress(Math.round(m.progress * 100));
    },
  });
  try {
    const { data } = await worker.recognize(file);
    return data.text;
  } finally {
    await worker.terminate();
  }
}

export function ReceiptScanner({
  categories,
  geminiReady,
  preset,
}: {
  categories: CategoryOption[];
  geminiReady: boolean;
  /** Opened from a transaction: match the receipt to it. */
  preset: PresetTransaction | null;
}) {
  const router = useRouter();
  const fileRef = useRef<HTMLInputElement>(null);
  const nextKey = useRef(1);
  // Reading, looking for the charge and saving each have their own pending state, so looking for
  // the charge never holds up Save (bug #23).
  const [busy, start] = useTransition();
  const [searching, startSearch] = useTransition();
  const [status, setStatus] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [draft, setDraft] = useState<{ readBy: ReceiptDraft['readBy']; rawText: string | null; fileName: string | null } | null>(null);
  const [merchant, setMerchant] = useState('');
  const [date, setDate] = useState('');
  const [total, setTotal] = useState('');
  const [tax, setTax] = useState('');
  const [lines, setLines] = useState<Line[]>([]);
  const [matches, setMatches] = useState<ReceiptMatch[] | null>(null);
  const [chosen, setChosen] = useState<number | null>(preset?.id ?? null);
  const byId = useMemo(() => new Map(categories.map((c) => [c.id, c])), [categories]);

  const line = (description: string, amountCents: number, categoryId: number | null): Line => ({
    key: nextKey.current++,
    description,
    amount: toText(amountCents),
    categoryId,
  });

  const lookForMatches = (input: { totalCents: number; date: string | null; merchant: string | null }) => {
    if (input.totalCents <= 0) return setMatches([]);
    startSearch(async () => {
      const result = await findReceiptMatches(input).catch(offline);
      if (!result.ok) return setError(result.error);
      setMatches(result.data);
      if (!preset) setChosen(result.data[0] && result.data[0].score >= 2.5 ? result.data[0].id : null);
    });
  };

  const load = (d: ReceiptDraft, fileName: string | null) => {
    setDraft({ readBy: d.readBy, rawText: d.rawText, fileName });
    setMerchant(d.merchant ?? '');
    setDate(d.date ?? '');
    setTotal(d.totalCents === null ? '' : toText(d.totalCents));
    setTax(d.taxCents ? toText(d.taxCents) : '');
    setLines(d.items.length ? d.items.map((i) => line(i.description, i.amountCents, i.categoryId)) : [line('', 0, null)]);
    setStatus(null);
    setDone(null);
    lookForMatches({ totalCents: d.totalCents ?? 0, date: d.date, merchant: d.merchant });
  };

  const choose = (file: File) =>
    start(async () => {
      setError(null);
      setDone(null);
      setMatches(null);
      const isPdf = file.type === 'application/pdf' || /\.pdf$/i.test(file.name);
      try {
        if (!isPdf && !geminiReady) {
          setStatus('Reading the receipt…');
          const text = await readInBrowser(file, (pct) => setStatus(`Reading the receipt… ${pct}%`));
          const result = await readReceiptText(text).catch(offline);
          if (!result.ok) throw new Error(result.error);
          if (result.data.items.length === 0) setError('No prices could be read from that photo. Try again in good light, flat and close up, or type the items below.');
          return load(result.data, file.name);
        }
        setStatus(isPdf ? 'Reading the PDF…' : 'Reading the receipt with Gemini…');
        const form = new FormData();
        form.set('file', isPdf ? file : await shrink(file));
        const result = await readReceipt(form).catch(offline);
        if (!result.ok) throw new Error(result.error);
        if (result.data.needsOcr) {
          setStatus('Reading the receipt…');
          const text = await readInBrowser(file, (pct) => setStatus(`Reading the receipt… ${pct}%`));
          const read = await readReceiptText(text).catch(offline);
          if (!read.ok) throw new Error(read.error);
          return load(read.data, file.name);
        }
        load(result.data.draft, file.name);
      } catch (e) {
        setStatus(null);
        setError(e instanceof Error ? e.message : 'The receipt could not be read.');
      }
    });

  const typeIn = () =>
    load({ merchant: preset?.name ?? null, date: preset?.date ?? null, items: [], subtotalCents: null, taxCents: 0, totalCents: preset ? Math.abs(preset.amountCents) : null, readBy: 'manual', rawText: null }, null);

  const reset = () => {
    setDraft(null);
    setLines([]);
    setMatches(null);
    setChosen(preset?.id ?? null);
    if (fileRef.current) fileRef.current.value = '';
  };

  const totalCents = toCents(total);
  const taxCents = tax.trim() ? toCents(tax) : 0;
  const parsedLines = lines.map((l) => ({ ...l, cents: toCents(l.amount) }));
  const itemsCents = parsedLines.reduce((s, l) => s + (l.cents ?? 0), 0);
  const chosenMatch = matches?.find((m) => m.id === chosen);
  const chargeCents = chosenMatch ? chosenMatch.amountCents : preset && chosen === preset.id ? preset.amountCents : totalCents ? -totalCents : null;
  const preview = useMemo(() => {
    if (chargeCents === null || parsedLines.some((l) => l.cents === null)) return null;
    try {
      return splitByCategory(chargeCents, parsedLines.map((l) => ({ amountCents: l.cents!, categoryId: l.categoryId })), null);
    } catch {
      return null;
    }
  }, [chargeCents, parsedLines]);

  const save = () =>
    start(async () => {
      setError(null);
      if (totalCents === null || totalCents <= 0) return setError('Enter the receipt total.');
      if (taxCents === null) return setError('The tax amount isn’t a number.');
      const bad = parsedLines.find((l) => l.cents === null || !l.description.trim());
      if (bad) return setError('Every line needs a description and a price.');
      const result = await saveReceiptItems({
        transactionId: chosen,
        merchant: merchant.trim() || null,
        date: date || null,
        totalCents,
        taxCents,
        readBy: draft!.readBy,
        fileName: draft!.fileName,
        rawText: draft!.rawText,
        items: parsedLines.map((l) => ({ description: l.description.trim(), amountCents: l.cents!, categoryId: l.categoryId })),
      }).catch(offline);
      if (!result.ok) return setError(result.error);
      const parts = result.data.splits.map((s) => `${s.categoryId ? byId.get(s.categoryId)?.label : 'No category'} ${money(Math.abs(s.amountCents))}`);
      setDone(
        chosen === null
          ? 'Receipt saved. Tally keeps looking for its charge in the background for up to 3 days and splits it when it shows up. You can leave this page.'
          : parts.length > 1
            ? `Saved and split: ${parts.join(' · ')}.`
            : `Saved. The charge is filed under ${parts[0] ?? 'its category'}.`,
      );
      reset();
      router.refresh();
    });

  const setLine = (key: number, patch: Partial<Line>) => setLines((prev) => prev.map((l) => (l.key === key ? { ...l, ...patch } : l)));

  if (!draft) {
    return (
      <div className="space-y-3">
        {preset && (
          <p className="rounded-xl bg-accent-soft px-4 py-3 text-sm text-accent">
            For {preset.name} · {money(Math.abs(preset.amountCents))} on {shortDate(preset.date)} ({preset.accountName})
          </p>
        )}
        <input
          ref={fileRef}
          type="file"
          accept="image/*,application/pdf"
          className="hidden"
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file) choose(file);
          }}
        />
        <div className="flex flex-wrap gap-2">
          <button type="button" disabled={busy} onClick={() => fileRef.current?.click()} className={`${buttonClass.primary} min-h-11`}>
            <Camera className="size-4" aria-hidden /> Take or choose a photo
          </button>
          <button type="button" disabled={busy} onClick={typeIn} className={`${buttonClass.secondary} min-h-11`}>
            Type it in
          </button>
        </div>
        {status && <p className="text-sm text-muted" role="status">{status}</p>}
        {error && <p className="text-sm text-neg" role="alert">{error}</p>}
        {done && <p className="rounded-xl bg-accent-soft px-4 py-3 text-sm text-accent" role="status">{done}</p>}
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <label className="col-span-2 block">
          <span className="mb-1 block text-xs font-medium text-muted">Store</span>
          <input value={merchant} onChange={(e) => setMerchant(e.target.value)} className={field} placeholder="Store name" />
        </label>
        <label className="block">
          <span className="mb-1 block text-xs font-medium text-muted">Date</span>
          <input type="date" value={date} onChange={(e) => setDate(e.target.value)} className={field} />
        </label>
        <label className="block">
          <span className="mb-1 block text-xs font-medium text-muted">Total paid</span>
          <input inputMode="decimal" value={total} onChange={(e) => setTotal(e.target.value)} className={`${field} num`} placeholder="0.00" />
        </label>
      </div>

      <div>
        <div className="mb-2 flex items-center justify-between">
          <h3 className="text-sm font-semibold">Items ({lines.length})</h3>
          <span className="text-xs text-muted">Discounts are negative</span>
        </div>
        <ul className="space-y-2">
          {lines.map((l) => {
            const color = l.categoryId ? byId.get(l.categoryId)?.color : undefined;
            return (
              <li key={l.key} className="grid grid-cols-[1fr_6rem_auto] gap-2 rounded-xl border-l-4 bg-surface-2 p-2 sm:grid-cols-[1fr_6rem_14rem_auto]" style={{ borderLeftColor: color ?? 'transparent' }}>
                <input aria-label="Item" value={l.description} onChange={(e) => setLine(l.key, { description: e.target.value })} className={field} placeholder="Item" />
                <input aria-label="Price" inputMode="decimal" value={l.amount} onChange={(e) => setLine(l.key, { amount: e.target.value })} className={`${field} num text-right ${toCents(l.amount) === null ? 'border-neg' : ''}`} />
                <button type="button" aria-label="Remove item" onClick={() => setLines((prev) => prev.filter((x) => x.key !== l.key))} className="row-span-1 flex min-h-11 min-w-11 items-center justify-center rounded-lg text-muted hover:bg-surface sm:order-last">
                  <Trash2 className="size-4" />
                </button>
                <select
                  aria-label="Category"
                  value={l.categoryId ?? ''}
                  onChange={(e) => setLine(l.key, { categoryId: e.target.value ? Number(e.target.value) : null })}
                  className={`${field} col-span-3 sm:col-span-1`}
                >
                  <option value="">Same as the transaction</option>
                  {categories.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.emoji} {c.label}
                    </option>
                  ))}
                </select>
              </li>
            );
          })}
        </ul>
        <button type="button" onClick={() => setLines((prev) => [...prev, line('', 0, null)])} className={`${buttonClass.ghost} mt-2 min-h-11`}>
          <Plus className="size-4" aria-hidden /> Add a line
        </button>
        <div className="mt-2 grid grid-cols-[1fr_auto] gap-x-4 gap-y-1 text-sm sm:max-w-sm">
          <span className="text-muted">Items</span>
          <span className="num text-right">{money(itemsCents)}</span>
          <label className="flex items-center text-muted" htmlFor="receipt-tax">Tax</label>
          <input id="receipt-tax" inputMode="decimal" value={tax} onChange={(e) => setTax(e.target.value)} className="num w-24 rounded-lg border border-line bg-surface-2 px-2 py-1 text-right text-sm" placeholder="0.00" />
          {totalCents !== null && taxCents !== null && itemsCents + taxCents !== totalCents && (
            <span className="col-span-2 text-xs text-warn">
              Items and tax come to {money(itemsCents + taxCents)}, the total says {money(totalCents)}. Fine for a tip or fee; otherwise check the lines.
              The charge is divided in proportion either way.
            </span>
          )}
        </div>
      </div>

      <div>
        <div className="mb-2 flex items-center justify-between gap-2">
          <h3 className="text-sm font-semibold">Which charge is it?</h3>
          <button
            type="button"
            disabled={searching || !totalCents}
            onClick={() => lookForMatches({ totalCents: totalCents ?? 0, date: date || null, merchant: merchant || null })}
            className={buttonClass.ghost}
          >
            Look again
          </button>
        </div>
        <ul className="divide-y divide-line rounded-xl border border-line">
          {preset && !matches?.some((m) => m.id === preset.id) && (
            <MatchRow id={preset.id} checked={chosen === preset.id} onPick={setChosen} title={preset.name} detail={`${shortDate(preset.date)} · ${preset.accountName}`} cents={preset.amountCents} />
          )}
          {matches === null || searching ? (
            <li className="p-3 text-sm text-muted">Looking… You can save now; Tally keeps looking after.</li>
          ) : (
            matches.map((m) => (
              <MatchRow
                key={m.id}
                id={m.id}
                checked={chosen === m.id}
                onPick={setChosen}
                title={m.merchant ?? m.name}
                detail={[shortDate(m.date), `${m.accountName}${m.accountMask ? ` ••${m.accountMask}` : ''}`, m.pending && 'Pending', m.hasReceipt && 'Has a receipt'].filter(Boolean).join(' · ')}
                cents={m.amountCents}
              />
            ))
          )}
          <MatchRow id={null} checked={chosen === null} onPick={setChosen} title="Not in Tally yet: keep looking" detail="Tally checks after every refresh for up to 3 days and splits the charge when it posts" cents={null} />
        </ul>
        {matches?.length === 0 && !preset && (
          <p className="mt-2 text-xs text-muted">
            No charge of {totalCents ? money(totalCents) : 'that amount'} (or up to 30% more, for a tip) near that date yet. Cards often take a day or
            two to post: save it and Tally will keep looking. If it isn&apos;t found in 3 days, you&apos;ll be told.
          </p>
        )}
      </div>

      {preview && preview.length > 0 && (
        <div className="rounded-xl bg-surface-2 p-3">
          <h3 className="mb-2 text-sm font-semibold">{chosen === null ? 'Breakdown' : 'How the charge will be split'}</h3>
          <ul className="space-y-1 text-sm">
            {preview.map((p) => {
              const c = p.categoryId ? byId.get(p.categoryId) : undefined;
              return (
                <li key={p.categoryId ?? 'none'} className="flex items-center justify-between gap-3">
                  <span className="flex min-w-0 items-center gap-2">
                    <span className="size-2.5 shrink-0 rounded-full" style={{ background: c?.color ?? 'var(--line)' }} />
                    <span className="truncate">{c ? `${c.emoji} ${c.label}` : 'The transaction’s category'}</span>
                  </span>
                  <span className="num font-medium">{money(Math.abs(p.amountCents))}</span>
                </li>
              );
            })}
          </ul>
          <p className="mt-2 text-xs text-muted">Tax{chargeCents !== null && totalCents !== null && Math.abs(chargeCents) !== totalCents ? ', tip and fees are' : ' is'} spread over the categories in proportion.</p>
        </div>
      )}

      {error && <p className="text-sm text-neg" role="alert">{error}</p>}
      <div className="flex flex-wrap gap-2">
        <button type="button" disabled={busy} onClick={save} className={`${buttonClass.primary} min-h-11`}>
          {chosen === null ? 'Save receipt' : 'Save and split the charge'}
        </button>
        <button type="button" disabled={busy} onClick={reset} className={`${buttonClass.secondary} min-h-11`}>
          Cancel
        </button>
      </div>
      {draft.rawText && (
        <details className="text-xs text-muted">
          <summary className="cursor-pointer py-1">Text read from the receipt</summary>
          <pre className="mt-1 max-h-60 overflow-auto whitespace-pre-wrap rounded-lg bg-surface-2 p-2">{draft.rawText}</pre>
        </details>
      )}
    </div>
  );
}

function MatchRow({
  id,
  checked,
  onPick,
  title,
  detail,
  cents,
}: {
  id: number | null;
  checked: boolean;
  onPick: (id: number | null) => void;
  title: string;
  detail: string;
  cents: number | null;
}) {
  return (
    <li>
      <label className={`flex min-h-11 cursor-pointer items-center gap-3 px-3 py-2.5 ${checked ? 'bg-accent-soft' : ''}`}>
        <input type="radio" name="receipt-match" checked={checked} onChange={() => onPick(id)} className="size-5 accent-[var(--accent)]" />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-medium">{title}</span>
          <span className="block truncate text-xs text-muted">{detail}</span>
        </span>
        {cents !== null && <span className="num shrink-0 text-sm font-medium">{money(cents)}</span>}
      </label>
    </li>
  );
}

/** Receipts you saved: what's on each, and the charge it split. Unmatched ones can be matched here. */
export function SavedReceipts({ receipts, categories }: { receipts: ReceiptRow[]; categories: CategoryOption[] }) {
  const router = useRouter();
  const byId = useMemo(() => new Map(categories.map((c) => [c.id, c])), [categories]);
  const [busy, start] = useTransition();
  const [deleting, setDeleting] = useState<ReceiptRow | null>(null);
  const [matching, setMatching] = useState<{ receiptId: number; options: ReceiptMatch[] } | null>(null);
  const [error, setError] = useState<string | null>(null);

  const findFor = (r: ReceiptRow) =>
    start(async () => {
      setError(null);
      const result = await findReceiptMatches({ totalCents: r.totalCents, date: r.date, merchant: r.merchant }).catch(offline);
      if (!result.ok) return setError(result.error);
      setMatching({ receiptId: r.id, options: result.data });
    });

  return (
    <>
      {error && <p className="mb-2 text-sm text-neg" role="alert">{error}</p>}
      <ul className="divide-y divide-line">
        {receipts.map((r) => {
          const byCategory = new Map<number | null, number>();
          for (const it of r.items) byCategory.set(it.categoryId, (byCategory.get(it.categoryId) ?? 0) + it.amountCents);
          return (
            <li key={r.id} className="py-2">
              <details>
                <summary className="flex cursor-pointer list-none items-center justify-between gap-3 py-1">
                  <span className="min-w-0">
                    <span className="block truncate text-sm font-medium">{r.merchant || 'Receipt'}</span>
                    <span className="block truncate text-xs text-muted">
                      {r.date ? shortDate(r.date) : 'No date'} · {r.items.length} items ·{' '}
                      <MatchState receipt={r} />
                    </span>
                  </span>
                  <span className="num shrink-0 text-sm font-medium">{money(r.totalCents)}</span>
                </summary>
                <div className="mt-2 space-y-3 pl-1">
                  <div className="flex flex-wrap gap-1.5">
                    {[...byCategory.entries()].map(([cid, cents]) => {
                      const c = cid ? byId.get(cid) : undefined;
                      return (
                        <span key={cid ?? 'none'} className="inline-flex items-center gap-1 rounded-full bg-surface-2 px-2 py-0.5 text-xs" style={{ boxShadow: `inset 3px 0 0 ${c?.color ?? 'var(--line)'}` }}>
                          {c ? `${c.emoji} ${c.label}` : 'Same as the transaction'} <span className="num">{money(cents)}</span>
                        </span>
                      );
                    })}
                  </div>
                  <ul className="text-xs text-muted">
                    {r.items.map((it) => (
                      <li key={it.id} className="flex justify-between gap-3 py-0.5">
                        <span className="truncate">{it.description}</span>
                        <span className="num">{money(it.amountCents)}</span>
                      </li>
                    ))}
                  </ul>
                  {r.transactionId ? (
                    <p className="text-xs text-muted">
                      Split the charge {r.txnName} · {r.txnDate && shortDate(r.txnDate)} · {r.txnAmountCents !== null && money(r.txnAmountCents)}.{' '}
                      <Link href={`/transactions?q=${encodeURIComponent(r.txnName ?? '')}`} className="text-accent">
                        See it
                      </Link>
                    </p>
                  ) : matching?.receiptId === r.id ? (
                    <ul className="divide-y divide-line rounded-xl border border-line">
                      {matching.options.length === 0 && <li className="p-3 text-xs text-muted">No charge that fits yet.</li>}
                      {matching.options.map((m) => (
                        <li key={m.id}>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() =>
                              start(async () => {
                                const result = await linkReceipt(r.id, m.id).catch(offline);
                                if (!result.ok) return setError(result.error);
                                setMatching(null);
                                router.refresh();
                              })
                            }
                            className="flex min-h-11 w-full items-center justify-between gap-3 px-3 py-2 text-left text-sm hover:bg-surface-2"
                          >
                            <span className="min-w-0">
                              <span className="block truncate font-medium">{m.merchant ?? m.name}</span>
                              <span className="block truncate text-xs text-muted">{shortDate(m.date)} · {m.accountName}</span>
                            </span>
                            <span className="num">{money(m.amountCents)}</span>
                          </button>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <div className="space-y-2">
                      {r.matchStatus === 'looking' && (
                        <p className="text-xs text-muted">
                          Tally is looking for this charge after every refresh{r.lookUntil && ` until ${lookDate(r.lookUntil)}`}, and splits it once it
                          posts. Or pick it yourself:
                        </p>
                      )}
                      {r.matchStatus === 'not_found' && (
                        <p className="text-xs text-neg" role="alert">
                          No charge of {money(r.totalCents)} near {r.date ? shortDate(r.date) : 'that date'} showed up in 3 days. Check the receipt&apos;s
                          total and date, match it by hand, or keep looking.
                        </p>
                      )}
                      <div className="flex flex-wrap gap-2">
                        <button type="button" disabled={busy} onClick={() => findFor(r)} className={`${buttonClass.secondary} min-h-11`}>
                          Match to a charge
                        </button>
                        {r.matchStatus !== 'looking' && (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() =>
                              start(async () => {
                                const result = await keepLookingForReceipt(r.id).catch(offline);
                                if (!result.ok) return setError(result.error);
                                router.refresh();
                              })
                            }
                            className={`${buttonClass.ghost} min-h-11`}
                          >
                            Keep looking 3 more days
                          </button>
                        )}
                      </div>
                    </div>
                  )}
                  <button type="button" disabled={busy} onClick={() => setDeleting(r)} className={`${buttonClass.ghost} min-h-11 text-neg`}>
                    Delete receipt
                  </button>
                </div>
              </details>
            </li>
          );
        })}
      </ul>
      <ConfirmDialog
        open={deleting !== null}
        title="Delete this receipt?"
        confirmLabel="Delete"
        danger
        busy={busy}
        onCancel={() => setDeleting(null)}
        onConfirm={() =>
          start(async () => {
            if (!deleting) return;
            const result = await removeReceipt(deleting.id).catch(offline);
            setDeleting(null);
            if (!result.ok) return setError(result.error);
            router.refresh();
          })
        }
      >
        {deleting?.transactionId ? 'The charge it split counts under one category again.' : 'Its items are deleted too.'}
      </ConfirmDialog>
    </>
  );
}

const lookDate = (d: Date | string) => new Date(d).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });

/** Matched, still being looked for in the background, or given up on after 3 days. */
function MatchState({ receipt }: { receipt: ReceiptRow }) {
  if (receipt.transactionId) return <span className="text-pos">Matched</span>;
  if (receipt.matchStatus === 'looking') return <span className="text-muted">Looking for its charge…</span>;
  if (receipt.matchStatus === 'not_found') return <span className="text-neg">No charge found in 3 days</span>;
  return <span className="text-warn">Not matched</span>;
}
