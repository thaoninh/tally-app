'use client';

import { Check, EyeOff, Loader2 } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import { editAccount } from '@/app/actions';
import { markNotDuplicate, undoNotDuplicate } from '@/app/actions-accounts';
import { HIDDEN_EFFECT } from '@/lib/account-names';
import { useAction, usePrompt, useToast } from './Feedback';

const small =
  'inline-flex min-h-11 items-center gap-1.5 rounded-xl border border-line bg-surface px-3 text-sm font-medium text-ink transition hover:bg-surface-2 disabled:opacity-50';

/**
 * "Possible duplicate of …" under an account on Accounts, with what to do about it (QA 2026-12-18
 * B8): "Hide this one" (the same hide as the eye button, so a bank connected twice isn't counted
 * twice) or "Not a duplicate" (remembered, with an optional reason). Both have Undo. Merging two
 * accounts isn't offered: their transactions would have to be matched one by one.
 */
export function DuplicateFlag({ id, label, others }: { id: number; label: string; others: string[] }) {
  const router = useRouter();
  const act = useAction();
  const toast = useToast();
  const prompt = usePrompt();
  const [pending, start] = useTransition();
  const [busy, setBusy] = useState<'hide' | 'keep' | null>(null);

  const setHidden = (hidden: boolean) =>
    start(async () => {
      setBusy('hide');
      const done = await act(() => editAccount(id, { hidden }));
      setBusy(null);
      if (!done.ok) return;
      router.refresh();
      if (hidden) toast.success(`Hid ${label}`, { label: 'Undo', run: () => setHidden(false) });
    });

  const notDuplicate = async () => {
    const reason = await prompt({
      title: 'Not a duplicate?',
      body: `Tally stops flagging ${label} and ${others.join(', ')}. It flags them again if another copy turns up.`,
      label: 'Why (optional)',
      placeholder: 'For example: two cards on one account',
      confirmLabel: 'Not a duplicate',
    });
    if (reason === null) return;
    start(async () => {
      setBusy('keep');
      const done = await act(() => markNotDuplicate(id, reason.trim() || null));
      setBusy(null);
      if (!done.ok) return;
      router.refresh();
      const marked = done.data;
      toast.success('Marked as not a duplicate', {
        label: 'Undo',
        run: () =>
          start(async () => {
            const undone = await act(() => undoNotDuplicate(marked));
            if (undone.ok) router.refresh();
          }),
      });
    });
  };

  return (
    <div className="col-span-full mt-1 rounded-xl bg-warn-soft px-3 py-2" data-testid="duplicate-hint">
      <p className="text-xs font-medium text-warn">
        Possible duplicate of {others.join(', ')}: same bank, last 4 and type. If it’s one account listed twice, hide the copy you don’t use.
      </p>
      <div className="mt-1.5 flex flex-wrap gap-2">
        <button type="button" className={small} disabled={pending} onClick={() => setHidden(true)} title={`Hide ${label}. ${HIDDEN_EFFECT}`}>
          {busy === 'hide' ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <EyeOff className="size-4" aria-hidden />}
          Hide this one
        </button>
        <button type="button" className={small} disabled={pending} onClick={notDuplicate}>
          {busy === 'keep' ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Check className="size-4" aria-hidden />}
          Not a duplicate
        </button>
      </div>
    </div>
  );
}
