'use server';

import { z } from 'zod';
import { getDb } from '@/db';
import { run } from '@/server/action-runner';
import { updateRule } from '@/server/rules';

const id = z.number().int().positive();

/** Settings → Rules → Edit (QA 2026-12-17 #16): returns how many transactions were filed again. */
export async function editRule(ruleId: number, patch: { match: string; categoryId: number }) {
  return run(async () =>
    updateRule(await getDb(), id.parse(ruleId), z.object({ match: z.string().max(100), categoryId: id }).parse(patch)),
  );
}
