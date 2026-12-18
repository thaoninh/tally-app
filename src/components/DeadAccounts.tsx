'use client';

import { ChevronDown, EyeOff, Loader2 } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import { editAccount } from '@/app/actions';
import { HIDDEN_EFFECT } from '@/lib/account-names';
import { useAction, useToast } from './Feedback';
import { Money } from './ui';

/**
 * Accounts that look closed (zero balance, no recent transactions), collapsed, each with a one-tap
 * Hide (QA finding 14). Hiding uses the same hidden flag as the eye button, with Undo.
 */
export function DeadAccounts({ accounts, days }: { accounts: { id: number; label: string; detail: string }[]; days: number }) {
  const router = useRouter();
  const act = useAction();
  const toast = useToast();
  const [pending, start] = useTransition();
  const [busy, setBusy] = useState<number | null>(null);
  if (accounts.length === 0) return null;

  const setHidden = (id: number, hidden: boolean, label: string) =>
    start(async () => {
      setBusy(id);
      const result = await act(() => editAccount(id, { hidden }));
      setBusy(null);
      if (!result.ok) return;
      router.refresh();
      if (hidden) toast.success(`Hid ${label}`, { label: 'Undo', run: () => setHidden(id, false, label) });
    });

  return (
    <details className="group card mt-4 p-4" data-testid="dead-accounts">
      <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-3 [&::-webkit-details-marker]:hidden">
        <span>
          <span className="block font-semibold">Dead accounts ({accounts.length})</span>
          <span className="block text-xs text-muted">$0 balance and no transactions in {days} days. Probably closed.</span>
        </span>
        <ChevronDown className="size-4 shrink-0 text-muted transition group-open:rotate-180" aria-hidden />
      </summary>
      <p className="mt-2 text-xs text-muted">{HIDDEN_EFFECT} Their balances are $0, so hiding them changes no total.</p>
      <ul className="mt-2 divide-y divide-line">
        {accounts.map((a) => (
          <li key={a.id} className="flex items-center justify-between gap-3 py-2">
            <span className="min-w-0">
              <span className="block truncate text-sm font-medium">{a.label}</span>
              <span className="block truncate text-xs text-muted">{a.detail}</span>
            </span>
            <span className="flex shrink-0 items-center gap-2">
              <Money cents={0} className="text-sm text-muted" />
              <button
                type="button"
                disabled={pending}
                onClick={() => setHidden(a.id, true, a.label)}
                title={`Hide this account. ${HIDDEN_EFFECT}`}
                className="flex min-h-11 items-center gap-1.5 rounded-xl border border-line px-3 text-sm font-medium text-muted hover:text-ink"
              >
                {busy === a.id ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <EyeOff className="size-4" aria-hidden />}
                Hide
              </button>
            </span>
          </li>
        ))}
      </ul>
    </details>
  );
}
