import { NotificationInbox } from '@/components/NotificationInbox';
import { PageHeader } from '@/components/ui';
import { getDb } from '@/db';
import { requireUser } from '@/server/auth';
import { noticeHref } from '@/lib/notice-link';
import { listNotifications } from '@/server/inbox';

export const metadata = { title: 'Notifications' };

const when = new Intl.DateTimeFormat('en-US', {
  dateStyle: 'medium',
  timeStyle: 'short',
  timeZone: process.env.TZ_HOUSEHOLD ?? 'America/Los_Angeles',
});

export default async function NotificationsPage() {
  const user = await requireUser();
  const rows = await listNotifications(await getDb(), user.id);
  return (
    <div className="mx-auto max-w-2xl">
      <PageHeader title="Notifications" subtitle="Everything Tally told you about. Unread ones are highlighted." />
      <NotificationInbox
        items={rows.map((r) => ({ id: r.id, title: r.title, body: r.body, url: noticeHref(r), read: r.readAt !== null, when: when.format(r.createdAt) }))}
      />
    </div>
  );
}
