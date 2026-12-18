'use server';

import { AMOUNT_TOO_BIG, amountTooBig } from '@/lib/amount-limit';
import { z } from 'zod';
import { getDb } from '@/db';
import { run } from '@/server/action-runner';
import { requireUser } from '@/server/auth';
import {
  addExpectedItem,
  deleteExpectedItem,
  markPredictionPaid,
  restoreExpectedItem,
  unmarkPredictionPaid,
} from '@/server/predictions';

/* Upcoming: bills you expect, and marking one paid (QA 2026-12-17 #20). */

const id = z.number().int().positive();
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Pick a date');
const key = z.string().min(3).max(300);

const expectedInput = z.object({
  label: z.string().trim().min(1, 'Name it, for example Water bill or Bonus').max(120),
  /** Negative for a bill, positive for money coming in. */
  amountCents: z.number().int().refine((n) => n !== 0, 'Enter an amount above zero').refine((n) => !amountTooBig(n), AMOUNT_TOO_BIG),
  date: isoDate,
  repeat: z.enum(['none', 'monthly']),
});

export async function addExpected(input: z.infer<typeof expectedInput>) {
  const user = await requireUser();
  return run(async () => addExpectedItem(await getDb(), expectedInput.parse(input), user.id));
}

export async function removeExpected(itemId: number) {
  return run(async () => deleteExpectedItem(await getDb(), id.parse(itemId)));
}

export async function undoRemoveExpected(itemId: number) {
  return run(async () => restoreExpectedItem(await getDb(), id.parse(itemId)));
}

export async function markUpcomingPaid(input: { key: string; due: string; label: string; amountCents: number }) {
  return run(async () =>
    markPredictionPaid(
      await getDb(),
      z.object({ key, due: isoDate, label: z.string().min(1).max(300), amountCents: z.number().int() }).parse(input),
    ),
  );
}

export async function undoUpcomingPaid(input: { key: string; due: string }) {
  return run(async () => {
    const parsed = z.object({ key, due: isoDate }).parse(input);
    await unmarkPredictionPaid(await getDb(), parsed.key, parsed.due);
  });
}
