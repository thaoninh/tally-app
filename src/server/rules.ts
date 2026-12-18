import { and, eq, ne, sql } from 'drizzle-orm';
import type { Db } from '@/db';
import { categories, rules } from '@/db/schema';
import { ruleTextProblem } from '@/lib/rules';
import { applyRuleText } from './mutations';

/**
 * Changes a rule's text or category (QA 2026-12-17 #16), then files every matching transaction you
 * didn't file by hand, as adding a rule does. Returns how many transactions changed. Transactions
 * the old text matched keep their category; a category you picked by hand is never touched.
 */
export async function updateRule(db: Db, id: number, patch: { match: string; categoryId: number }): Promise<number> {
  const problem = ruleTextProblem(patch.match);
  if (problem) throw new Error(problem);
  const match = patch.match.trim();
  const [category] = await db.select({ kind: categories.kind }).from(categories).where(eq(categories.id, patch.categoryId));
  if (!category) throw new Error('That category no longer exists');
  if (category.kind === 'group') throw new Error('Pick a category under the property, not the property itself');
  return db.transaction(async (raw) => {
    const tx = raw as unknown as Db;
    const [rule] = await tx.select().from(rules).where(eq(rules.id, id));
    if (!rule) throw new Error('That rule was already deleted');
    const [same] = await tx
      .select({ id: rules.id })
      .from(rules)
      .where(
        and(
          ne(rules.id, id),
          sql`lower(${rules.match}) = ${match.toLowerCase()}`,
          rule.accountId === null ? sql`${rules.accountId} is null` : eq(rules.accountId, rule.accountId),
        ),
      );
    if (same) throw new Error(`There's already a rule for “${match}”. Edit that one instead.`);
    await tx.update(rules).set({ match, categoryId: patch.categoryId }).where(eq(rules.id, id));
    return applyRuleText(tx, match, patch.categoryId);
  });
}
