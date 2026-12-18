'use client';

import { offline } from '@/lib/friendly-error';
import { FileUp, Plus } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import { createManualAccount, previewStatementImport, readStatementFile, removeStatementImport, runStatementImport } from '@/app/actions';
import { money, shortDate as day } from '@/lib/format';
import type { Statement } from '@/lib/statement-import';
import type { StatementAccount, StatementPlan } from '@/server/statement-import';
import { ConfirmDialog } from './ConfirmDialog';
import { buttonClass } from './ui';

const shortDate = (iso: string) => `${day(iso)}, ${iso.slice(0, 4)}`;
const field = 'w-full rounded-lg border border-line bg-surface-2 px-3 py-2.5 text-sm outline-none focus:border-accent';

const owes = (a: StatementAccount) => a.type === 'credit_card' || a.type === 'loan';

export function StatementImport({ accounts, initialAccountId }: { accounts: StatementAccount[]; initialAccountId: number | null }) {
  const router = useRouter();
  const [accountId, setAccountId] = useState<number | null>(initialAccountId ?? accounts[0]?.id ?? null);
  const [statement, setStatement] = useState<Statement | null>(null);
  const [fileName, setFileName] = useState('');
  const [chargesPositive, setChargesPositive] = useState<boolean | undefined>(undefined);
  const [balance, setBalance] = useState('');
  const [plan, setPlan] = useState<StatementPlan | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<'apply' | 'undo' | null>(null);
  const [busy, start] = useTransition();
  const account = accounts.find((a) => a.id === accountId) ?? null;

  const preview = (id: number | null, source: Statement | null, positive: boolean | undefined) => {
    setPlan(null);
    if (!id || !source) return;
    start(async () => {
      setError(null);
      const result = await previewStatementImport(id, source, { chargesPositive: positive }).catch(offline);
      if (result.ok) setPlan(result.data);
      else setError(result.error);
    });
  };

  const balanceCents = () => {
    const v = balance.replace(/[$,\s]/g, '');
    return v && Number.isFinite(Number(v)) ? Math.round(Math.abs(Number(v)) * 100) : null;
  };

  const apply = () =>
    start(async () => {
      if (!accountId || !statement || !plan) return;
      const result = await runStatementImport(accountId, fileName, statement, { chargesPositive: plan.chargesPositive, balanceCents: balanceCents() }).catch(offline);
      setConfirm(null);
      if (!result.ok) return setError(result.error);
      setDone(
        `Added ${result.data.inserted} transactions to ${plan.accountName}${
          result.data.balanceCents !== null ? `; balance set to ${money(result.data.balanceCents)}` : ''
        }. They show “From statement” in Transactions; new ones wait in Review for a category.`,
      );
      setBalance('');
      preview(accountId, statement, plan.chargesPositive);
      router.refresh();
    });

  const undo = () =>
    start(async () => {
      if (!accountId) return;
      const result = await removeStatementImport(accountId).catch(offline);
      setConfirm(null);
      if (!result.ok) return setError(result.error);
      setDone(`Removed ${result.data} transactions that came from statements.`);
      preview(accountId, statement, chargesPositive);
      router.refresh();
    });

  if (accounts.length === 0) {
    return <p className="text-sm text-muted">Add the card below first, then import its statement here.</p>;
  }

  return (
    <div className="space-y-4">
      <label className="block space-y-1 text-sm">
        <span className="font-medium">Account</span>
        <select
          className={field}
          value={accountId ?? ''}
          onChange={(e) => {
            const id = Number(e.target.value);
            setAccountId(id);
            setDone(null);
            preview(id, statement, chargesPositive);
          }}
        >
          {accounts.map((a) => (
            <option key={a.id} value={a.id}>
              {a.name}
              {a.mask ? ` ··${a.mask}` : ''}
              {a.institutionName ? ` · ${a.institutionName}` : ''}
            </option>
          ))}
        </select>
        {account && (
          <span className="block text-xs text-muted">
            {account.lastDate ? `Latest transaction ${shortDate(account.lastDate)}` : 'No transactions yet'}
            {account.fromStatements ? ` · ${account.fromStatements} from statements` : ''}
          </span>
        )}
      </label>

      <label className={`${buttonClass.secondary} w-full cursor-pointer sm:w-auto`}>
        <FileUp className="size-4" aria-hidden />
        {fileName || 'Choose the statement (PDF, CSV or QFX)'}
        <input
          type="file"
          accept=".pdf,.csv,.qfx,.ofx,application/pdf,text/csv"
          className="sr-only"
          onChange={async (e) => {
            const file = e.target.files?.[0];
            if (!file) return;
            setDone(null);
            setFileName(file.name);
            setChargesPositive(undefined);
            setStatement(null);
            setPlan(null);
            setError(null);
            // Read once on the server; only what's extracted comes back. The file isn't kept.
            const form = new FormData();
            form.set('file', file);
            e.target.value = '';
            start(async () => {
              const result = await readStatementFile(form).catch(offline);
              if (!result.ok) return setError(result.error);
              setStatement(result.data.statement);
              preview(accountId, result.data.statement, undefined);
            });
          }}
        />
      </label>

      {error && <p className="rounded-xl bg-neg/10 px-3 py-2 text-sm text-neg">{error}</p>}
      {done && <p className="rounded-xl bg-pos/10 px-3 py-2 text-sm text-pos">{done}</p>}
      {busy && <p className="text-sm text-muted">Checking…</p>}

      {plan && (
        <div className="space-y-3 rounded-xl border border-line p-3 text-sm">
          <p>
            {plan.rows} rows from {plan.from && shortDate(plan.from)} to {plan.to && shortDate(plan.to)}
            {plan.unreadable ? `, ${plan.unreadable} unreadable` : ''}.
          </p>
          {plan.format !== 'ofx' && (
            <label className="flex items-start gap-2">
              <input
                type="checkbox"
                className="mt-1 size-4"
                checked={plan.chargesPositive}
                onChange={(e) => {
                  setChargesPositive(e.target.checked);
                  preview(accountId, statement, e.target.checked);
                }}
              />
              <span>
                Purchases are positive in this file
                <span className="block text-xs text-muted">
                  Amex and Synchrony (Amazon) statements list purchases as positive and payments as negative. Tally guessed this; check the examples below.
                </span>
              </span>
            </label>
          )}
          <p className="text-xs text-muted">
            {[plan.alreadyLoaded && `${plan.alreadyLoaded} imported before`, plan.matched && `${plan.matched} already in Tally (same amount within two days)`]
              .filter(Boolean)
              .join(' · ') || 'None of these are in Tally yet.'}
          </p>
          <p className={plan.add ? 'font-medium text-accent' : 'text-muted'}>
            {plan.add ? `Adds ${plan.add}: ${money(plan.chargesCents)} in purchases, ${money(plan.creditsCents)} in payments and credits` : 'Adds nothing new'}
          </p>
          {plan.examples.length > 0 && (
            <ul className="divide-y divide-line">
              {plan.examples.map((x, i) => (
                <li key={i} className="flex justify-between gap-3 py-1.5">
                  <span className="min-w-0 truncate">
                    <span className="text-muted">{day(x.date)}</span> {x.description}
                  </span>
                  <span className={`shrink-0 tabular-nums ${x.amountCents < 0 ? 'text-neg' : 'text-pos'}`}>{money(x.amountCents)}</span>
                </li>
              ))}
            </ul>
          )}
          {account && (
            <label className="block space-y-1">
              <span className="font-medium">{owes(account) ? 'Balance owed now' : 'Balance now'} (optional)</span>
              <input
                inputMode="decimal"
                className={field}
                placeholder={
                  plan.fileBalanceCents !== null
                    ? `From the statement: ${money(Math.abs(plan.fileBalanceCents))}`
                    : `Currently ${money(Math.abs(account.balanceCents))}`
                }
                value={balance}
                onChange={(e) => setBalance(e.target.value)}
              />
              <span className="block text-xs text-muted">
                {plan.fileBalanceCents !== null ? 'Leave empty to use the balance in the statement.' : 'This file has no balance; leave empty to keep the current one.'}
              </span>
            </label>
          )}
          <button
            type="button"
            className={`${buttonClass.primary} w-full sm:w-auto`}
            disabled={busy || (plan.add === 0 && balanceCents() === null && plan.fileBalanceCents === null)}
            onClick={() => setConfirm('apply')}
          >
            {plan.add ? `Add ${plan.add} transactions` : 'Update the balance'}
          </button>
        </div>
      )}

      {account && account.fromStatements > 0 && (
        <button type="button" className={buttonClass.danger} disabled={busy} onClick={() => setConfirm('undo')}>
          Remove the {account.fromStatements} statement transactions in {account.name}
        </button>
      )}

      <ConfirmDialog
        open={confirm !== null}
        title={confirm === 'undo' ? `Remove statement transactions from ${account?.name}?` : `Add ${plan?.add ?? 0} transactions to ${plan?.accountName}?`}
        danger={confirm === 'undo'}
        confirmLabel={confirm === 'undo' ? 'Remove' : 'Add'}
        busy={busy}
        onConfirm={confirm === 'undo' ? undo : apply}
        onCancel={() => setConfirm(null)}
      >
        <p className="text-sm text-muted">
          {confirm === 'undo'
            ? 'Every transaction in this account marked “From statement” is deleted. The account stays.'
            : 'They are marked “From statement”. Importing the same or an overlapping statement again adds nothing twice.'}
        </p>
      </ConfirmDialog>
    </div>
  );
}

export function AddManualAccount() {
  const router = useRouter();
  const [name, setName] = useState('');
  const [institution, setInstitution] = useState('');
  const [mask, setMask] = useState('');
  const [type, setType] = useState<'credit_card' | 'checking' | 'savings' | 'loan' | 'other'>('credit_card');
  const [error, setError] = useState<string | null>(null);
  const [busy, start] = useTransition();
  return (
    <form
      className="grid grid-cols-1 gap-3 sm:grid-cols-2"
      onSubmit={(e) => {
        e.preventDefault();
        start(async () => {
          setError(null);
          const result = await createManualAccount({ name, institutionName: institution || null, mask: mask || null, type }).catch(offline);
          if (!result.ok) return setError(result.error);
          setName('');
          setInstitution('');
          setMask('');
          router.replace(`/accounts/statements?account=${result.data}`);
          router.refresh();
        });
      }}
    >
      <label className="space-y-1 text-sm">
        <span className="font-medium">Name</span>
        <input className={field} value={name} onChange={(e) => setName(e.target.value)} placeholder="Amazon Store Card" required />
      </label>
      <label className="space-y-1 text-sm">
        <span className="font-medium">Bank</span>
        <input className={field} value={institution} onChange={(e) => setInstitution(e.target.value)} placeholder="Synchrony" />
      </label>
      <label className="space-y-1 text-sm">
        <span className="font-medium">Last 4 digits</span>
        <input className={field} value={mask} onChange={(e) => setMask(e.target.value)} inputMode="numeric" placeholder="1234" />
      </label>
      <label className="space-y-1 text-sm">
        <span className="font-medium">Type</span>
        <select className={field} value={type} onChange={(e) => setType(e.target.value as typeof type)}>
          <option value="credit_card">Credit card</option>
          <option value="checking">Checking</option>
          <option value="savings">Savings</option>
          <option value="loan">Loan</option>
          <option value="other">Other</option>
        </select>
      </label>
      {error && <p className="text-sm text-neg sm:col-span-2">{error}</p>}
      <button type="submit" className={`${buttonClass.secondary} sm:col-span-2 sm:justify-self-start`} disabled={busy}>
        <Plus className="size-4" aria-hidden />
        {busy ? 'Adding…' : 'Add account'}
      </button>
    </form>
  );
}
