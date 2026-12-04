'use client';

import { Eye, EyeOff, Loader2, Pencil, Trash2 } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import { disconnect, editAccount } from '@/app/actions';
import { connectionConfirm } from '@/lib/connection-actions';
import { ConfirmDialog } from './ConfirmDialog';
import { iconButtonClass } from './ui';

export function AccountControls({
  id,
  name,
  nickname,
  originalName,
  hidden,
}: {
  id: number;
  /** What is shown: the nickname if there is one. */
  name: string;
  nickname: string | null;
  originalName: string;
  hidden: boolean;
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  return (
    <span className="flex shrink-0 gap-1">
      <button
        type="button"
        aria-label={`Set a nickname for ${name}`}
        title="Give this account a nickname"
        disabled={pending}
        className="rounded-lg p-2 text-muted hover:bg-surface-2 hover:text-ink"
        onClick={() => {
          const next = window.prompt(`Nickname for ${originalName}\n(leave empty to show the bank's name)`, nickname ?? '');
          if (next !== null && next.trim() !== (nickname ?? '')) {
            start(async () => { await editAccount(id, { nickname: next }); router.refresh(); });
          }
        }}
      >
        <Pencil className="size-4" />
      </button>
      <button
        type="button"
        aria-label={hidden ? `Show ${name}` : `Hide ${name}`}
        title={hidden ? 'Count this account again' : 'Hide this account and leave it out of totals'}
        disabled={pending}
        className="rounded-lg p-2 text-muted hover:bg-surface-2 hover:text-ink"
        onClick={() => start(async () => { await editAccount(id, { hidden: !hidden }); router.refresh(); })}
      >
        {hidden ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
      </button>
    </span>
  );
}

/** Removes a Plaid connection after a confirm window that warns it can't come back (bug #27). */
export function DisconnectButton({ id, name }: { id: number; name: string }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [asking, setAsking] = useState(false);
  const confirm = connectionConfirm('remove', name);
  return (
    <>
      <button
        type="button"
        aria-label={`${confirm.label}: ${name}`}
        title={confirm.label}
        className={iconButtonClass.danger}
        disabled={pending}
        onClick={() => setAsking(true)}
      >
        {pending ? <Loader2 className="size-5 animate-spin" aria-hidden /> : <Trash2 className="size-5" aria-hidden />}
        <span className="hidden sm:inline">{pending ? 'Removing…' : 'Remove'}</span>
      </button>
      <ConfirmDialog
        open={asking}
        title={confirm.title}
        confirmLabel={confirm.confirmLabel}
        danger
        busy={pending}
        onCancel={() => setAsking(false)}
        onConfirm={() =>
          start(async () => {
            const result = await disconnect(id);
            setAsking(false);
            if (!result.ok) window.alert(result.error);
            router.refresh();
          })
        }
      >
        {confirm.body.map((line) => (
          <p key={line} className="mt-2 first:mt-0">
            {line}
          </p>
        ))}
      </ConfirmDialog>
    </>
  );
}
