'use client';

import { CheckCheck, Trash2 } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useTransition } from 'react';
import { readAllNotifications, readNotification } from '@/app/actions';
import { deleteNotices, undoDeleteNotices } from '@/app/actions-accounts';
import { useAction, useToast } from './Feedback';
import { buttonClass, Empty } from './ui';

export type InboxItem = { id: number; title: string; body: string; url: string; read: boolean; when: string };

export function NotificationInbox({ items }: { items: InboxItem[] }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const unread = items.filter((i) => !i.read).length;
  const run = useAction();
  const toast = useToast();
  const act = (work: () => Promise<{ ok: true; data: unknown } | { ok: false; error: string }>) =>
    start(async () => {
      const done = await run(work);
      if (done.ok) router.refresh();
    });
  const read = items.filter((i) => i.read).length;
  /** Delete one, or every read one, with Undo (QA 2026-12-18 B8). */
  const remove = (ids: number[] | 'read') =>
    start(async () => {
      const done = await run(() => deleteNotices(ids));
      if (!done.ok) return;
      router.refresh();
      const { count, at } = done.data;
      if (count === 0) return;
      toast.success(count === 1 ? 'Notification deleted' : `${count} notifications deleted`, {
        label: 'Undo',
        run: () => act(() => undoDeleteNotices(at)),
      });
    });

  if (items.length === 0) return <Empty>No notifications yet. They show up here after Tally refreshes.</Empty>;
  return (
    <div>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <p className="shrink-0 text-sm text-muted">{unread === 0 ? 'All read.' : `${unread} unread`}</p>
        <span className="ml-auto flex gap-2">
          <button type="button" className={`${buttonClass.secondary} min-h-11`} disabled={pending || read === 0} onClick={() => remove('read')}>
            <Trash2 className="size-4" aria-hidden /> Clear read
          </button>
          <button type="button" className={`${buttonClass.secondary} min-h-11`} disabled={pending || unread === 0} onClick={() => act(readAllNotifications)}>
            <CheckCheck className="size-4" aria-hidden /> Mark all as read
          </button>
        </span>
      </div>
      <ul className="divide-y divide-line overflow-hidden rounded-xl border border-line">
        {items.map((n) => (
          <li key={n.id} className={`flex items-start gap-3 p-3 ${n.read ? 'bg-surface' : 'bg-accent-soft'}`} data-unread={!n.read || undefined}>
            <span aria-hidden className={`mt-1.5 size-2 shrink-0 rounded-full ${n.read ? 'bg-transparent' : 'bg-accent'}`} />
            <Link
              href={n.url}
              className="min-w-0 flex-1"
              onClick={() => {
                if (!n.read) void readNotification(n.id, true);
              }}
            >
              <span className={`block text-sm ${n.read ? 'font-medium text-muted' : 'font-semibold'}`}>{n.title}</span>
              {n.body && <span className="block text-sm text-muted">{n.body}</span>}
              <span className="mt-0.5 block text-xs text-muted">{n.when}</span>
            </Link>
            <button
              type="button"
              className={`${buttonClass.ghost} -my-1 min-h-11 shrink-0 px-2 py-1 text-xs`}
              disabled={pending}
              onClick={() => act(() => readNotification(n.id, !n.read))}
            >
              {n.read ? 'Mark unread' : 'Mark read'}
            </button>
            <button
              type="button"
              aria-label={`Delete: ${n.title}`}
              title="Delete"
              disabled={pending}
              onClick={() => remove([n.id])}
              className="-my-1 inline-flex size-11 shrink-0 items-center justify-center rounded-xl text-muted transition hover:bg-surface-2 hover:text-neg disabled:opacity-50"
            >
              <Trash2 className="size-4" aria-hidden />
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
