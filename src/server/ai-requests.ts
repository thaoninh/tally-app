import { and, desc, eq } from 'drizzle-orm';
import type { Db } from '@/db';
import { aiRequests } from '@/db/schema';
import { AiFailure } from './ai';
import { recordEvent } from './events';
import { notifyUser, type Notice, type Sender } from './notify';

/**
 * Gemini answers written in the background (bug #21). Gemini can take minutes, so instead of making
 * the page wait (and giving up after a fixed time), the request is started, the page says "come back
 * later", and the person is notified when the answer is saved or when it failed.
 */

/** Longer than any request can run (Vercel stops the function after 300 s), so a row still "running" past this was cut off. */
export const AI_REQUEST_STALE_MS = 6 * 60 * 1000;

const CUT_OFF = 'Gemini took too long to answer. Try again.';

/** What a page shows for a topic. `T` is the saved answer. */
export type AiState<T> =
  | { status: 'none' }
  | { status: 'running'; startedAt: string }
  | { status: 'failed'; error: string }
  | { status: 'done'; result: T };

type Latest = { id: number; status: 'running' | 'done' | 'failed'; error: string | null; startedAt: Date; finishedAt: Date | null };

async function latest(db: Db, topic: string): Promise<Latest | null> {
  const [row] = await db.select().from(aiRequests).where(eq(aiRequests.topic, topic)).orderBy(desc(aiRequests.startedAt), desc(aiRequests.id)).limit(1);
  return row ?? null;
}

const isStale = (row: Latest, now: Date) => row.status === 'running' && now.getTime() - row.startedAt.getTime() > AI_REQUEST_STALE_MS;

/**
 * The state of a topic: still being written, failed, or the saved answer. A failure only shows when
 * it is newer than the saved answer, so an old answer isn't hidden by nothing, nor a new failure by an old answer.
 */
export async function aiState<T extends { createdAt: Date | string }>(
  db: Db,
  topic: string,
  saved: () => Promise<T | null>,
  now = new Date(),
): Promise<AiState<T>> {
  const [row, answer] = await Promise.all([latest(db, topic), saved()]);
  if (row?.status === 'running' && !isStale(row, now)) return { status: 'running', startedAt: row.startedAt.toISOString() };
  const failedAt = row && (row.status === 'failed' || isStale(row, now)) ? row.startedAt : null;
  if (failedAt && (!answer || new Date(answer.createdAt) < failedAt)) {
    return { status: 'failed', error: row!.status === 'failed' ? (row!.error ?? CUT_OFF) : CUT_OFF };
  }
  return answer ? { status: 'done', result: answer } : { status: 'none' };
}

/**
 * Records a new request for `topic`, unless one is already being written (then that one is reused,
 * so a double tap or a second person doesn't spend another Gemini call). `started` is false when reused.
 */
export async function beginAiRequest(db: Db, topic: string, userId: string | null, now = new Date()): Promise<{ id: number; started: boolean }> {
  const row = await latest(db, topic);
  if (row && row.status === 'running' && !isStale(row, now)) return { id: row.id, started: false };
  if (row && isStale(row, now)) {
    await db.update(aiRequests).set({ status: 'failed', error: CUT_OFF, finishedAt: now }).where(eq(aiRequests.id, row.id));
  }
  const [created] = await db.insert(aiRequests).values({ topic, userId, status: 'running', startedAt: now }).returning({ id: aiRequests.id });
  return { id: created!.id, started: true };
}

export type AiNotices = { ready: Notice; failed: (error: string) => Notice };

/**
 * Does the work (which saves the answer), marks the request done or failed, and notifies whoever
 * asked. Never throws: it runs after the page already has its response.
 */
export async function runAiRequest(
  db: Db,
  requestId: number,
  work: () => Promise<unknown>,
  notices: AiNotices | null,
  send?: Sender,
): Promise<'done' | 'failed'> {
  let error: string | null = null;
  try {
    await work();
  } catch (e) {
    error = e instanceof Error ? e.message : 'Something went wrong';
    if (e instanceof AiFailure) await recordEvent(db, 'ai', error).catch(() => undefined);
    else console.error('Background AI request failed', e);
  }
  const [row] = await db
    .update(aiRequests)
    .set({ status: error ? 'failed' : 'done', error, finishedAt: new Date() })
    .where(and(eq(aiRequests.id, requestId), eq(aiRequests.status, 'running')))
    .returning({ userId: aiRequests.userId });
  if (row?.userId && notices) {
    const notice = error ? notices.failed(error) : notices.ready;
    await notifyUser(db, row.userId, notice, send).catch((e) => console.error('AI notice failed', e));
  }
  return error ? 'failed' : 'done';
}

/** The same state with the answer's date as text, so it can go to the browser. */
export function forBrowser<T extends { createdAt: Date }>(state: AiState<T>): AiState<Omit<T, 'createdAt'> & { createdAt: string }> {
  return state.status === 'done' ? { status: 'done', result: { ...state.result, createdAt: state.result.createdAt.toISOString() } } : state;
}
