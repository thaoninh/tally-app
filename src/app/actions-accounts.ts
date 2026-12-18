'use server';

import { z } from 'zod';
import { getDb } from '@/db';
import { run } from '@/server/action-runner';
import { requireUser } from '@/server/auth';
import { dismissAccountDuplicate, undoDismissAccountDuplicate } from '@/server/duplicates';
import { dismissEvents, restoreEvents } from '@/server/events';
import { deleteNotifications, restoreNotifications } from '@/server/inbox';

/* Resolving or dismissing what Tally flags, each with Undo (QA 2026-12-18 B8). */

const id = z.number().int().positive();
const ids = z.array(id).max(500);
/** The moment a dismiss or delete returned, passed back by Undo. */
const at = z.iso.datetime();

/** Accounts → "Not a duplicate": returns the accounts marked, for Undo. */
export async function markNotDuplicate(accountId: number, reason: string | null) {
  return run(async () => dismissAccountDuplicate(await getDb(), id.parse(accountId), z.string().max(200).nullable().parse(reason)));
}

export async function undoNotDuplicate(accountIds: number[]) {
  return run(async () => undoDismissAccountDuplicate(await getDb(), ids.parse(accountIds)));
}

/** Settings → Recent problems → Dismiss (one) or Dismiss all. */
export async function dismissProblems(eventIds: number[] | 'all') {
  return run(async () => dismissEvents(await getDb(), eventIds === 'all' ? 'all' : ids.parse(eventIds)));
}

export async function undoDismissProblems(when: string) {
  return run(async () => restoreEvents(await getDb(), at.parse(when)));
}

/** Notifications → Delete (one) or Clear read. */
export async function deleteNotices(noticeIds: number[] | 'read') {
  const user = await requireUser();
  return run(async () => deleteNotifications(await getDb(), user.id, noticeIds === 'read' ? 'read' : ids.parse(noticeIds)));
}

export async function undoDeleteNotices(when: string) {
  const user = await requireUser();
  return run(async () => restoreNotifications(await getDb(), user.id, at.parse(when)));
}
