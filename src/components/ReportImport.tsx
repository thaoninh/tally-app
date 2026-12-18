'use client';

import { offline } from '@/lib/friendly-error';
import { FileUp, Trash2 } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import { previewReportImport, removeReportImport, runReportImport } from '@/app/actions';
import { money, shortDate as day } from '@/lib/format';

const shortDate = (iso: string) => `${day(iso)}, ${iso.slice(0, 4)}`;
import type { ImportPlan, Target } from '@/server/report-import';
import { REMOVE_WORD } from '@/lib/type-to-confirm';
import { ConfirmDialog } from './ConfirmDialog';
import { useConfirm } from './Feedback';
import { OverflowMenu } from './OverflowMenu';
import { buttonClass } from './ui';

type Account = { id: number; name: string; mask: string | null; connected: boolean };

const targetValue = (t: Target) => String(t);
const parseTarget = (v: string): Target => (v === 'new' || v === 'skip' ? v : Number(v));

export function ReportImport({ accounts, alreadyFromReport }: { accounts: Account[]; alreadyFromReport: number }) {
  const [text, setText] = useState<string | null>(null);
  const [fileName, setFileName] = useState('');
  const [plan, setPlan] = useState<ImportPlan | null>(null);
  const [mapping, setMapping] = useState<Record<string, Target>>({});
  const [includeInRange, setIncludeInRange] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<'apply' | null>(null);
  const [busy, start] = useTransition();
  const router = useRouter();
  const ask = useConfirm();

  const preview = (source: string, map: Record<string, Target>, inRange: boolean) =>
    start(async () => {
      setError(null);
      const result = await previewReportImport(source, { mapping: map, includeInRange: inRange }).catch(offline);
      if (result.ok) setPlan(result.data);
      else setError(result.error);
    });

  const onFile = async (file: File | undefined) => {
    if (!file) return;
    setDone(null);
    setFileName(file.name);
    const content = await file.text();
    setText(content);
    setMapping({});
    preview(content, {}, includeInRange);
  };

  const change = (account: string, value: string) => {
    const next = { ...mapping, [account]: parseTarget(value) };
    setMapping(next);
    if (text) preview(text, next, includeInRange);
  };

  const apply = () =>
    start(async () => {
      if (!text) return;
      const result = await runReportImport(text, { mapping, includeInRange }).catch(offline);
      setConfirm(null);
      if (!result.ok) return setError(result.error);
      router.refresh();
      setDone(
        `Added ${result.data.inserted} transactions${result.data.created.length ? ` and ${result.data.created.length} manual accounts (${result.data.created.map((c) => c.name).join(', ')})` : ''}. They show “From report” in Transactions.`,
      );
      preview(text, mapping, includeInRange);
    });

  /** Deletes every "From report" row: behind the ⋯ menu and a typed REMOVE, since it can't be undone. */
  const undo = async () => {
    const ok = await ask({
      title: `Remove all ${alreadyFromReport} transactions from reports?`,
      body: 'Every transaction marked “From report” is deleted, on every account. Accounts made for them stay. This can’t be undone; you would have to load the reports again.',
      confirmLabel: 'Remove all',
      danger: true,
      typeToConfirm: REMOVE_WORD,
    });
    if (!ok) return;
    start(async () => {
      setError(null);
      const result = await removeReportImport().catch(offline);
      if (!result.ok) return setError(result.error);
      setDone(`Removed ${result.data} transactions that came from a report.`);
      router.refresh();
      if (text) preview(text, mapping, includeInRange);
    });
  };

  return (
    <div className="space-y-4">
      <label className={`${buttonClass.secondary} cursor-pointer`}>
        <FileUp className="size-4" aria-hidden />
        {fileName || 'Choose the export (.csv)'}
        <input type="file" accept=".csv,text/csv" className="sr-only" onChange={(e) => onFile(e.target.files?.[0])} />
      </label>
      <label className="flex items-start gap-2 text-sm">
        <input
          type="checkbox"
          className="mt-0.5"
          checked={includeInRange}
          onChange={(e) => {
            setIncludeInRange(e.target.checked);
            if (text) preview(text, mapping, e.target.checked);
          }}
        />
        <span>
          Also add rows Tally doesn&apos;t have inside the dates a connected account already covers.
          <span className="block text-xs text-muted">Off by default: these are usually the same purchase with a changed amount, such as a tip.</span>
        </span>
      </label>

      {error && <p className="rounded-xl bg-neg/10 px-3 py-2 text-sm text-neg">{error}</p>}
      {done && <p className="rounded-xl bg-pos/10 px-3 py-2 text-sm text-pos">{done}</p>}
      {busy && <p className="text-sm text-muted">Checking…</p>}

      {plan && (
        <>
          <p className="text-sm">
            {plan.total} rows from {plan.from && shortDate(plan.from)} to {plan.to && shortDate(plan.to)}
            {plan.unreadable ? `, ${plan.unreadable} unreadable` : ''}. <strong>{plan.add} would be added.</strong>
          </p>
          <ul className="divide-y divide-line rounded-xl border border-line">
            {plan.accounts.map((a) => (
              <li key={a.account} className="space-y-2 p-3 text-sm">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="min-w-0 font-medium break-words">{a.account}</span>
                  <span className="text-xs text-muted">
                    {a.rows} rows · {shortDate(a.from)} – {shortDate(a.to)}
                  </span>
                </div>
                <select
                  aria-label={`Where ${a.account} goes`}
                  value={targetValue(a.target)}
                  onChange={(e) => change(a.account, e.target.value)}
                  className="w-full rounded-lg border border-line bg-surface px-2 py-1.5"
                >
                  <option value="new">New manual account{a.suggested === 'new' ? ' (suggested)' : ''}</option>
                  <option value="skip">Skip this account{a.suggested === 'skip' ? ' (suggested)' : ''}</option>
                  {accounts.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.name}
                      {t.mask ? ` ··${t.mask}` : ''}
                      {t.connected ? ' (connected)' : ''}
                      {a.suggested === t.id ? ' (same number)' : ''}
                    </option>
                  ))}
                </select>
                <p className="text-xs text-muted">
                  {[
                    a.alreadyLoaded && `${a.alreadyLoaded} loaded before`,
                    a.matched && `${a.matched} already in Tally`,
                    a.inRange && `${a.inRange} inside Plaid's dates (from ${a.plaidFrom && shortDate(a.plaidFrom)}), not added`,
                    a.pending && `${a.pending} pending, skipped`,
                  ]
                    .filter(Boolean)
                    .join(' · ') ||
                    (a.candidates.length === 0 && a.target === 'skip'
                      ? a.mask
                        ? 'No Tally account has this number. Pick the connected account it is, or a new manual account.'
                        : 'No account number in the export, so it is skipped.'
                      : 'Nothing in Tally yet')}
                </p>
                <p className={a.add ? 'font-medium text-accent' : 'text-muted'}>
                  {a.add ? `Adds ${a.add}, ${shortDate(a.addFrom!)} – ${shortDate(a.addTo!)}` : 'Adds nothing'}
                </p>
              </li>
            ))}
          </ul>
          {plan.unmapped.length > 0 && (
            <p className="text-sm text-muted">
              No Tally category for {plan.unmapped.map((u) => `${u.category} (${u.count})`).join(', ')}: those go to Review and still count as spending
              or income by their sign.
            </p>
          )}
          {plan.overlaps.length > 0 && (
            <div className="text-sm">
              <p className="font-medium">Overlaps with what you entered by hand</p>
              <ul className="list-disc pl-5 text-muted">
                {plan.overlaps.map((o) => (
                  <li key={`${o.kind}:${o.name}`}>
                    {o.count} {o.kind === 'income' ? 'deposits' : 'payments'} from “{o.name}” ({money(o.cents)}) would now match a real transaction, so Tally stops
                    estimating them. Nothing is counted twice.
                  </li>
                ))}
              </ul>
            </div>
          )}
          <button type="button" className={buttonClass.primary} disabled={busy || plan.add === 0} onClick={() => setConfirm('apply')}>
            Add {plan.add} transactions
          </button>
        </>
      )}

      {alreadyFromReport > 0 && (
        <div className="flex items-center justify-between gap-3 border-t border-line pt-3">
          <p className="text-sm text-muted">{alreadyFromReport} transactions in Tally came from reports.</p>
          <OverflowMenu
            label="More report actions"
            busy={busy}
            items={[
              {
                label: `Remove all ${alreadyFromReport} imported`,
                danger: true,
                icon: <Trash2 className="size-4" aria-hidden />,
                onSelect: undo,
              },
            ]}
          />
        </div>
      )}

      <ConfirmDialog
        open={confirm !== null}
        title={`Add ${plan?.add ?? 0} transactions?`}
        confirmLabel="Add"
        busy={busy}
        onConfirm={apply}
        onCancel={() => setConfirm(null)}
      >
        <p className="text-sm text-muted">They are marked “From report”. Loading the same file again adds nothing.</p>
      </ConfirmDialog>
    </div>
  );
}
