'use client';

import { CheckCheck } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useTransition } from 'react';
import { readAllNotifications, readNotification } from '@/app/actions';
import { buttonClass, Empty } from './ui';

export type InboxItem = { id: number; title: string; body: string; url: string; read: boolean; when: string };

export function NotificationInbox({ items }: { items: InboxItem[] }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const unread = items.filter((i) => !i.read).length;
  const act = (work: () => Promise<unknown>) =>
    start(async () => {
      await work();
      router.refresh();
    });

  if (items.length === 0) return <Empty>No notifications yet. They show up here after Tally refreshes.</Empty>;
  return (
    <div>
      <div className="mb-3 flex items-center justify-between gap-2">
        <p className="text-sm text-muted">{unread === 0 ? 'All read.' : `${unread} unread`}</p>
        <button type="button" className={buttonClass.secondary} disabled={pending || unread === 0} onClick={() => act(readAllNotifications)}>
          <CheckCheck className="size-4" aria-hidden /> Mark all as read
        </button>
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
              className={`${buttonClass.ghost} shrink-0 px-2 py-1 text-xs`}
              disabled={pending}
              onClick={() => act(() => readNotification(n.id, !n.read))}
            >
              {n.read ? 'Mark unread' : 'Mark read'}
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
