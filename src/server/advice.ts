import { and, count, desc, eq, gt, ne } from 'drizzle-orm';
import { createHash } from 'node:crypto';
import type { Db } from '@/db';
import { aiState, forBrowser } from './ai-requests';
import { aiSuggestions, type Area } from '@/db/schema';
import { buildCashFlowPrompt, dollars, merchantLines, type CashFlowSummary } from '@/lib/advice';
import { categoryLabel } from '@/lib/categories';
import { cashFlowInsights } from '@/lib/cashflow-insights';
import { housingCategoryIds, isFixedCost } from '@/lib/fixed-costs';
import type { Period } from '@/lib/periods';
import type { AiPort } from './ai';
import { flows, listCategories, listTransactions } from './data';

/** Calls to the AI allowed in any 24 hours, so the free plan is never exceeded. */
export const AI_DAILY_LIMIT = 10;

/** Saved answers that did not come from the AI (a built-in joke) and so don't count toward the cap. */
export const BUILT_IN_MODEL = 'built-in';

/** AI calls made in the 24 hours before `now`. */
export async function aiCallsInLastDay(db: Db, now: Date): Promise<number> {
  const since = new Date(now.getTime() - 24 * 60 * 60 * 1000);
  const [used] = await db
    .select({ n: count() })
    .from(aiSuggestions)
    .where(and(gt(aiSuggestions.createdAt, since), ne(aiSuggestions.model, BUILT_IN_MODEL)));
  return used?.n ?? 0;
}

/** The ai_suggestions / ai_requests topic of a period's ideas. */
export const cashFlowTopic = (period: Period) => `cashflow:${period.key}`;
const topic = cashFlowTopic;

const INCOME_LABELS: Record<Area, string> = {
  job: 'Job income',
  rental: 'Investment property income',
  business: 'Business income',
  card_benefit: 'Card benefits',
  personal: 'Other income',
};

const CATEGORY_LINES = 10;
const FIXED_LINES = 15;
const OTHER_LINES = 8;

/**
 * The prompt for a period: income, spending by category, how heavy the fixed costs are, and the
 * biggest merchants. Null when the period has no money in or out at all.
 */
export async function cashFlowPrompt(db: Db, period: Period): Promise<string | null> {
  const [rows, categories, expenses] = await Promise.all([
    flows(db, period.from, period.to),
    listCategories(db),
    listTransactions(db, { flow: { kind: 'expense' }, from: period.from, to: period.to, limit: 5000 }),
  ]);
  const insights = cashFlowInsights(rows);
  if (insights.income === 0 && insights.spending === 0) return null;

  const byId = new Map(categories.map((c) => [c.id, c]));
  const housing = housingCategoryIds(categories);
  const nameOf = (id: number | null) => {
    const category = id === null ? undefined : byId.get(id);
    return category ? categoryLabel(category, byId) : 'No category';
  };
  const named = insights.categories.map((c) => ({ name: nameOf(c.categoryId), dollars: dollars(c.cents) }));
  const shownCategories = named.slice(0, CATEGORY_LINES);
  const restCategories = named.slice(CATEGORY_LINES);
  if (restCategories.length > 0) {
    shownCategories.push({
      name: `${restCategories.length} smaller categories`,
      dollars: restCategories.reduce((s, c) => s + c.dollars, 0),
    });
  }
  const incomeByArea = new Map<Area, number>();
  for (const r of rows) if (r.kind === 'income') incomeByArea.set(r.area, (incomeByArea.get(r.area) ?? 0) + r.cents);

  const merchantRows = expenses.map((r) => ({
    merchant: r.merchant,
    name: r.name,
    categoryName: r.categoryId === null ? null : nameOf(r.categoryId),
    amountCents: r.amountCents,
    recurring: r.recurring,
  }));
  const summary: CashFlowSummary = {
    label: period.label,
    incomeDollars: dollars(insights.income),
    spendingDollars: dollars(insights.spending),
    fixedDollars: dollars(insights.fixed),
    recurringDollars: dollars(insights.recurring),
    incomeBySource: [...incomeByArea.entries()]
      .filter(([, cents]) => cents > 0)
      .sort((a, b) => b[1] - a[1])
      .map(([area, cents]) => ({ name: INCOME_LABELS[area], dollars: dollars(cents) })),
    categories: shownCategories,
    fixedLines: merchantLines(merchantRows.filter((_, i) => isFixedCost(expenses[i]!, housing)), FIXED_LINES),
    otherLines: merchantLines(merchantRows.filter((_, i) => !isFixedCost(expenses[i]!, housing)), OTHER_LINES),
  };
  return buildCashFlowPrompt(summary);
}

export type Advice = { text: string; cached: boolean; createdAt: Date; callsLeft: number };

/**
 * Suggestions for a better cash flow. The saved answer is reused while the numbers are the same;
 * a new call to the AI happens only for new numbers or when asked to refresh, within the daily cap.
 */
/** Saved ideas for exactly these numbers, if Gemini has written them (a changed number means new ideas are needed). */
export async function savedCashFlowAdvice(db: Db, period: Period, now = new Date(), prompt?: string | null): Promise<Advice | null> {
  const text = prompt === undefined ? await cashFlowPrompt(db, period) : prompt;
  if (!text) return null;
  const fingerprint = createHash('sha256').update(text).digest('hex').slice(0, 40);
  const [saved] = await db
    .select()
    .from(aiSuggestions)
    .where(and(eq(aiSuggestions.topic, topic(period)), eq(aiSuggestions.fingerprint, fingerprint)))
    .orderBy(desc(aiSuggestions.createdAt))
    .limit(1);
  if (!saved) return null;
  const callsLeft = Math.max(0, AI_DAILY_LIMIT - (await aiCallsInLastDay(db, now)));
  return { text: saved.content, cached: true, createdAt: saved.createdAt, callsLeft };
}

/** Where Gemini's ideas for a period stand: being written, failed, or saved. Pass the prompt when it's already built. */
export async function cashFlowState(db: Db, period: Period, prompt?: string | null) {
  return forBrowser(await aiState(db, cashFlowTopic(period), () => savedCashFlowAdvice(db, period, new Date(), prompt)));
}

export async function cashFlowAdvice(
  db: Db,
  ai: AiPort,
  period: Period,
  options: { refresh?: boolean; now?: Date } = {},
): Promise<Advice> {
  const now = options.now ?? new Date();
  const prompt = await cashFlowPrompt(db, period);
  if (!prompt) throw new Error('There is no money in or out in this period yet.');
  const fingerprint = createHash('sha256').update(prompt).digest('hex').slice(0, 40);
  if (!options.refresh) {
    const saved = await savedCashFlowAdvice(db, period, now, prompt);
    if (saved) return saved;
  }
  const callsLeft = Math.max(0, AI_DAILY_LIMIT - (await aiCallsInLastDay(db, now)));
  if (callsLeft === 0) {
    throw new Error(`The daily limit of ${AI_DAILY_LIMIT} AI suggestions was reached. Try again tomorrow, or copy the prompt into another AI app.`);
  }
  const text = await ai.suggest(prompt);
  await db.insert(aiSuggestions).values({ topic: topic(period), fingerprint, content: text, model: ai.model, createdAt: now });
  return { text, cached: false, createdAt: now, callsLeft: callsLeft - 1 };
}
