import { revalidatePath } from 'next/cache';
import { getDb } from '@/db';
import { friendlyError } from '@/lib/friendly-error';
import { AiFailure } from '@/server/ai';
import { requireUser } from '@/server/auth';
import { recordEvent } from '@/server/events';

/**
 * How every server action runs, shared so actions can live in more than one `'use server'` file
 * (`src/app/actions.ts`, `src/app/actions-*.ts`). Not a server action itself: this file has no
 * `'use server'`, so the browser can't call these directly.
 */
export type ActionResult<T = undefined> = { ok: true; data: T } | { ok: false; error: string };

/** A change: checks the session, refreshes the pages on success, records the failure otherwise. */
export async function run<T>(work: () => Promise<T>): Promise<ActionResult<T>> {
  await requireUser();
  try {
    const data = await work();
    revalidatePath('/', 'layout');
    return { ok: true, data };
  } catch (error) {
    // Plain words for the person (a ZodError's own message is JSON); the technical text goes in the details.
    const message = friendlyError(error);
    const technical = error instanceof Error ? error.message : String(error);
    await recordEvent(await getDb(), 'action', message, technical !== message ? { technical: technical.slice(0, 500) } : undefined).catch(() =>
      console.error('Action failed', error),
    );
    return { ok: false, error: message };
  }
}

/** Like run, for reads that change nothing, so the pages are not refreshed afterwards. */
export async function ask<T>(kind: string, work: () => Promise<T>): Promise<ActionResult<T>> {
  await requireUser();
  try {
    return { ok: true, data: await work() };
  } catch (error) {
    const message = friendlyError(error);
    // Keep the reason, never the prompt or the key.
    if (error instanceof AiFailure) await recordEvent(await getDb(), kind, message).catch(() => undefined);
    return { ok: false, error: message };
  }
}
