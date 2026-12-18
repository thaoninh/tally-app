'use client';

import { Eye, EyeOff, Loader2, Pencil, Trash2 } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useTransition } from 'react';
import { disconnect, editAccount } from '@/app/actions';
import { accountActionLabels } from '@/lib/account-actions';
import { connectionConfirm } from '@/lib/connection-actions';
import { useAction, useConfirm, usePrompt } from './Feedback';
import { OverflowMenu } from './OverflowMenu';
import { rowAction } from './row-action';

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
  const prompt = usePrompt();
  const act = useAction();
  const labels = accountActionLabels(name, hidden);

  const rename = async () => {
    const next = await prompt({
      title: `Nickname for ${originalName}`,
      label: 'Nickname',
      body: "Leave it empty to show the bank's name.",
      initial: nickname ?? '',
      placeholder: originalName,
      confirmLabel: 'Save',
    });
    if (next === null || next.trim() === (nickname ?? '')) return;
    start(async () => {
      const done = await act(() => editAccount(id, { nickname: next }), {
        success: next.trim() ? `Now shown as ${next.trim()}` : `Shown as ${originalName} again`,
      });
      if (done.ok) router.refresh();
    });
  };

  const toggleHidden = () =>
    start(async () => {
      const done = await act(() => editAccount(id, { hidden: !hidden }));
      if (done.ok) router.refresh();
    });

  return (
    <span className="flex shrink-0 items-center gap-1">
      <button
        type="button"
        aria-label={labels.nickname.aria}
        title={labels.nickname.title}
        disabled={pending}
        className={rowAction}
        onClick={rename}
      >
        <Pencil className="size-4" aria-hidden />
        {labels.nickname.text}
      </button>
      <button
        type="button"
        aria-label={labels.visibility.aria}
        title={labels.visibility.title}
        disabled={pending}
        className={rowAction}
        onClick={toggleHidden}
      >
        {hidden ? <Eye className="size-4" aria-hidden /> : <EyeOff className="size-4" aria-hidden />}
        {labels.visibility.text}
      </button>
    </span>
  );
}

/**
 * The ⋯ More menu on a connection row, holding "Remove connection" (bug #27). Removing can't be
 * undone and costs a Plaid connection to add back, so it sits behind the menu and asks for the
 * institution's name (or REMOVE) to be typed first.
 */
export function ConnectionMenu({ id, name }: { id: number; name: string }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const confirm = useConfirm();
  const act = useAction();
  const text = connectionConfirm('remove', name);

  const remove = async () => {
    const ok = await confirm({
      title: text.title,
      body: text.body.map((line) => (
        <p key={line} className="mt-2 first:mt-0">
          {line}
        </p>
      )),
      confirmLabel: text.confirmLabel,
      danger: true,
      typeToConfirm: text.typeToConfirm,
    });
    if (!ok) return;
    start(async () => {
      const done = await act(() => disconnect(id), { success: `${name} connection removed` });
      if (done.ok) router.refresh();
    });
  };

  if (pending) {
    return (
      <span className="inline-flex size-11 items-center justify-center text-muted" role="status" aria-label={`Removing ${name}`}>
        <Loader2 className="size-5 animate-spin" aria-hidden />
      </span>
    );
  }
  return (
    <OverflowMenu
      label={`More for ${name}`}
      items={[{ label: text.label, danger: true, icon: <Trash2 className="size-4" aria-hidden />, onSelect: remove }]}
    />
  );
}
