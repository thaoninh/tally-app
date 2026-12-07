'use server';

import { revalidatePath } from 'next/cache';
import { after } from 'next/server';
import { z } from 'zod';
import { getDb, type Db } from '@/db';
import { AREAS, BUG_STATUSES, WATCH_LISTS, CATEGORY_KINDS, INCOME_FREQUENCIES } from '@/db/schema';
import { monthPeriod, yearPeriod, type Period } from '@/lib/periods';
import { HOLDING_SORT_KEYS, type HoldingSort } from '@/lib/holding-groups';
import { AiFailure, geminiConfigured, geminiJson, getAi } from '@/server/ai';
import { askTally as askTallyFor, cancelTally, confirmTally, MAX_TEXT, recentTally, refineTally, undoTally } from '@/server/assistant';
import { MAX_TARGETS } from '@/server/assistant/shared';
import { aiCallsInLastDay, cashFlowAdvice, cashFlowPrompt, cashFlowState, cashFlowTopic, AI_DAILY_LIMIT } from '@/server/advice';
import { beginAiRequest, runAiRequest } from '@/server/ai-requests';
import { newsBriefing, newsBriefingState, newsPrompt, newsTopic } from '@/server/news';
import { CARD_TOPIC, cardAdvice, cardAdviceState, cardPrompt, setCardPerk, setCardProduct } from '@/server/card-review';
import { applyCardUpdate, dismissCardUpdate, lookupCard, lookupState, lookupTopic, resetCardProduct, saveCardProduct } from '@/server/card-products';
import { getCardResearch } from '@/server/card-research';
import { refreshSharedCards } from '@/server/shared-cards';
import { requireUser } from '@/server/auth';
import {
  createCategory,
  createProperty,
  createRule,
  deleteCategory,
  deleteRule,
  getPhoneNumber,
  setPhoneNumber,
  setHoldingsSort,
  setAccountCostBasis,
  setTransactionCategory,
  setTransactionsCategory,
  setTransactionFlags,
  updateAccount,
  updateCategory,
  updateTransaction,
} from '@/server/mutations';
import { plaidConfigured } from '@/server/plaid';
import { recordEvent } from '@/server/events';
import { getPlaid } from '@/server/plaid-instance';
import { refreshHomeValues, RENTCAST_LIMIT, setHomeValueSource } from '@/server/homes';
import { createMortgage, deleteMortgage, updateMortgage } from '@/server/loans';
import { addBugComment, createBugReport, deleteBugComment, deleteBugReport, setBugStatus, updateBugReport } from '@/server/bugs';
import { BUG_IMAGE_TYPES, MAX_BUG_IMAGES } from '@/lib/bugs';
import { isThemeKey, type ThemeKey } from '@/lib/themes';
import { addToWatchlist, removeFromWatchlist, setWatchOrder } from '@/server/quotes';
import { setHoldingOverride } from '@/server/holding-overrides';
import { addManualHolding, deleteManualHolding, updateManualHolding } from '@/server/manual-holdings';
import { createIncomeSource, deleteIncomeSource, setAllIncomeSources, updateIncomeSource } from '@/server/income';
import { addManualTransaction, deleteManualTransaction, manualEntryAccounts, updateManualTransaction } from '@/server/manual-transactions';
import { rentcastConfigured } from '@/server/rentcast';
import { applyReportImport, planReportImport, undoReportImport } from '@/server/report-import';
import {
  addManualAccount,
  applyStatementImport,
  extractStatement,
  MANUAL_ACCOUNT_TYPES,
  planStatementImport,
  undoStatementImport,
} from '@/server/statement-import';
import { deleteSavedReport, saveReport } from '@/server/reports';
import { deleteReceipt, draftFromText, keepLooking, matchReceipt, readReceiptFile, receiptMatches, saveReceipt, splitsFor } from '@/server/receipts';
import { savePlan } from '@/server/forecast';
import { checkReceipts, notifyUser, pushConfigured, sendToUser, syncAllAndNotify, weekAheadNotice } from '@/server/notify';
import { markAllNotificationsRead, markNotificationRead } from '@/server/inbox';
import { resumePrediction, stopPrediction, upcomingPredictions } from '@/server/predictions';
import { todayIso } from '@/lib/format';
import { getFeatures, removePushDevice, saveNotificationPrefs, savePushDevice, setColorTheme, setFeatures, setThemeAppIcon } from '@/server/mutations';
import { isFeatureKey } from '@/lib/features';
import {
  accessTokenFor,
  connectItem,
  disconnectItem,
  syncItem,
  type SyncResult,
} from '@/server/sync';

export type ActionResult<T = undefined> = { ok: true; data: T } | { ok: false; error: string };

async function run<T>(work: () => Promise<T>): Promise<ActionResult<T>> {
  await requireUser();
  try {
    const data = await work();
    revalidatePath('/', 'layout');
    return { ok: true, data };
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Something went wrong';
    await recordEvent(await getDb(), 'action', message).catch(() => console.error('Action failed', error));
    return { ok: false, error: message };
  }
}

const id = z.number().int().positive();

/** "2026-11" for a month or "2026" for a year, as the Cash flow page shows them. */
function periodFrom(key: string): Period {
  if (/^\d{4}-(0[1-9]|1[0-2])$/.test(key)) return monthPeriod(key);
  if (/^\d{4}$/.test(key)) return yearPeriod(Number(key));
  throw new Error('Unknown period');
}

/** Like run, for reads that change nothing, so the pages are not refreshed afterwards. */
async function ask<T>(kind: string, work: () => Promise<T>): Promise<ActionResult<T>> {
  await requireUser();
  try {
    return { ok: true, data: await work() };
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Something went wrong';
    // Keep the reason, never the prompt or the key.
    if (error instanceof AiFailure) await recordEvent(await getDb(), kind, message).catch(() => undefined);
    return { ok: false, error: message };
  }
}

/** The cash flow prompt, to copy into any AI app, whether Gemini is set up here, and where its ideas stand. */
export async function cashFlowPromptFor(periodKey: string) {
  return ask('ai', async () => {
    const db = await getDb();
    const period = periodFrom(z.string().parse(periodKey));
    const prompt = await cashFlowPrompt(db, period);
    return {
      prompt,
      geminiReady: geminiConfigured(),
      dailyLimit: AI_DAILY_LIMIT,
      state: await cashFlowState(db, period, prompt),
    };
  });
}

/** Where Gemini's ideas for this period stand: being written, failed, or saved. */
export async function cashFlowSuggestionsStatus(periodKey: string) {
  return ask('ai', async () => {
    const db = await getDb();
    const period = periodFrom(z.string().parse(periodKey));
    return cashFlowState(db, period, await cashFlowPrompt(db, period));
  });
}

/**
 * Asks Gemini for ideas for a better cash flow. Saved ideas come back at once; otherwise Gemini
 * writes them in the background (it can take minutes) and the person is notified when they're ready.
 */
export async function cashFlowSuggestions(periodKey: string, refresh: boolean) {
  const user = await requireUser();
  return ask('ai', async () => {
    const db = await getDb();
    const period = periodFrom(z.string().parse(periodKey));
    const prompt = await cashFlowPrompt(db, period);
    if (!prompt) throw new Error('There is no money in or out in this period yet.');
    if (!z.boolean().parse(refresh)) {
      const saved = await cashFlowState(db, period, prompt);
      if (saved.status === 'done' || saved.status === 'running') return saved;
    }
    const ai = getAi();
    await requireAiCallLeft(db);
    const request = await beginAiRequest(db, cashFlowTopic(period), user.id);
    if (request.started) {
      const url = /^\d{4}$/.test(period.key) ? `/cash-flow?y=${period.key}` : `/cash-flow?m=${period.key}`;
      after(() =>
        runAiRequest(db, request.id, () => cashFlowAdvice(db, ai, period, { refresh: true }), {
          ready: { title: 'Cash flow ideas are ready', body: `Gemini's ideas for ${period.label} are in. Open Cash flow and tap Ideas to improve.`, url, tag: `ai:${cashFlowTopic(period)}` },
          failed: (error) => ({ title: 'Cash flow ideas didn’t finish', body: error, url, tag: `ai:${cashFlowTopic(period)}` }),
        }),
      );
    }
    return cashFlowState(db, period, prompt);
  });
}

/** Today's News feed briefing prompt, to copy into any AI app, and whether Gemini is set up here. */
export async function newsPromptFor() {
  const user = await requireUser();
  return ask('ai', async () => ({
    prompt: await newsPrompt(await getDb(), user.id),
    geminiReady: geminiConfigured(),
    dailyLimit: AI_DAILY_LIMIT,
  }));
}

/** Where today's briefing stands: being written, failed, or saved. */
export async function newsBriefingStatus() {
  return ask('ai', async () => newsBriefingState(await getDb()));
}

/**
 * Asks Gemini for today's briefing. A saved briefing comes back at once; otherwise Gemini writes it
 * in the background (it can take minutes) and the person is notified when it's ready.
 */
export async function newsSuggestions(refresh: boolean) {
  const user = await requireUser();
  return ask('ai', async () => {
    const db = await getDb();
    const today = todayIso();
    if (!z.boolean().parse(refresh)) {
      const state = await newsBriefingState(db, today);
      if (state.status === 'done' || state.status === 'running') return state;
    }
    const ai = getAi();
    await requireAiCallLeft(db);
    const prompt = await newsPrompt(db, user.id, today);
    const request = await beginAiRequest(db, newsTopic(today), user.id);
    if (request.started) {
      after(() =>
        runAiRequest(db, request.id, () => newsBriefing(db, ai, prompt, today, { refresh: true }), {
          ready: { title: 'Your briefing is ready', body: 'Gemini finished today’s briefing. Open News feed to read it.', url: '/news', tag: `ai:${newsTopic(today)}` },
          failed: (error) => ({ title: 'Your briefing didn’t finish', body: error, url: '/news', tag: `ai:${newsTopic(today)}` }),
        }),
      );
    }
    return newsBriefingState(db, today);
  });
}

/** Where Gemini's card fee review stands (bug #34): being written, failed, or saved for today's numbers. */
export async function cardAdviceStatus() {
  return ask('ai', async () => {
    const db = await getDb();
    return cardAdviceState(db, await cardPrompt(db, todayIso()));
  });
}

/**
 * Asks Gemini whether each card's fee is worth it and how to get more from it (bug #34). A saved
 * answer for the same numbers comes back at once; otherwise Gemini writes it in the background.
 */
export async function cardAdviceSuggestions(refresh: boolean) {
  const user = await requireUser();
  return ask('ai', async () => {
    const db = await getDb();
    const today = todayIso();
    const prompt = await cardPrompt(db, today);
    if (!prompt) throw new Error('No credit card has fees, benefits or spending in the last 12 months.');
    if (!z.boolean().parse(refresh)) {
      const saved = await cardAdviceState(db, prompt);
      if (saved.status === 'done' || saved.status === 'running') return saved;
    }
    const ai = getAi();
    await requireAiCallLeft(db);
    const request = await beginAiRequest(db, CARD_TOPIC, user.id);
    if (request.started) {
      const url = '/accounts/cards';
      after(() =>
        runAiRequest(db, request.id, () => cardAdvice(db, ai, today, { refresh: true }), {
          ready: { title: 'Your card review is ready', body: 'Gemini finished looking at your card fees and benefits.', url, tag: `ai:${CARD_TOPIC}` },
          failed: (error) => ({ title: 'Your card review didn’t finish', body: error, url, tag: `ai:${CARD_TOPIC}` }),
        }),
      );
    }
    return cardAdviceState(db, prompt);
  });
}

/** Which card product an account is, on Card fees vs. benefits (null = let Tally guess). */
export async function chooseCardProduct(accountId: number, product: string | null): Promise<ActionResult<null>> {
  await requireUser();
  try {
    await setCardProduct(await getDb(), z.number().int().parse(accountId), z.string().max(40).nullable().parse(product));
    revalidatePath('/accounts/cards');
    return { ok: true, data: null };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : 'Could not save' };
  }
}

/** Whether the household uses a card perk that leaves no transaction (null = not said). */
export async function chooseCardPerk(accountId: number, benefitKey: string, using: boolean | null): Promise<ActionResult<null>> {
  const user = await requireUser();
  try {
    await setCardPerk(await getDb(), z.number().int().parse(accountId), z.string().max(40).parse(benefitKey), z.boolean().nullable().parse(using), user.id);
    revalidatePath('/accounts/cards');
    return { ok: true, data: null };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : 'Could not save' };
  }
}

const cardKey = z.string().regex(/^[a-z0-9_]{2,40}$/);

/**
 * Looks a card up with Gemini and Google Search: a card Tally knows (`key`, to check for changes) or
 * a new one by name for an account. It runs in the background; what it finds waits on Card fees vs.
 * benefits until someone applies it.
 */
export async function lookUpCard(input: { key?: string | null; accountId?: number | null; name?: string | null }) {
  const user = await requireUser();
  return ask('ai', async () => {
    const db = await getDb();
    const key = input.key ? cardKey.parse(input.key) : null;
    const accountId = input.accountId == null ? null : z.number().int().parse(input.accountId);
    const name = input.name == null ? null : z.string().trim().min(2, 'Type the card’s name').max(80).parse(input.name);
    if (!key && !name) throw new Error('Type the card’s name.');
    const research = getCardResearch();
    await requireAiCallLeft(db);
    const topic = lookupTopic({ key, accountId });
    const request = await beginAiRequest(db, topic, user.id);
    if (request.started) {
      const url = '/accounts/cards';
      after(() =>
        runAiRequest(db, request.id, () => lookupCard(db, research, { key: key ?? undefined, name: name ?? undefined, accountId, userId: user.id, today: todayIso() }), {
          ready: { title: 'Card lookup finished', body: 'Open Fees vs. benefits to see what Gemini found.', url, tag: `ai:${topic}` },
          failed: (error) => ({ title: 'Card lookup didn’t finish', body: error, url, tag: `ai:${topic}` }),
        }),
      );
    }
    return { topic, state: await lookupState(db, topic) };
  });
}

export async function cardLookupStatus(topic: string) {
  return ask('ai', async () => lookupState(await getDb(), z.string().startsWith('card-lookup:').max(80).parse(topic)));
}

/** Saves the household's own copy of a card's benefits (checked against cardProductSchema). */
export async function saveCardBenefits(data: unknown): Promise<ActionResult<null>> {
  const user = await requireUser();
  try {
    await saveCardProduct(await getDb(), data, 'edited', user.id);
    revalidatePath('/accounts/cards', 'layout');
    return { ok: true, data: null };
  } catch (error) {
    if (error instanceof z.ZodError) {
      const issue = error.issues[0];
      return { ok: false, error: `${issue?.path.join(' › ') || 'Card'}: ${issue?.message ?? 'not valid'}` };
    }
    return { ok: false, error: error instanceof Error ? error.message : 'Could not save' };
  }
}

/** Back to the benefits Tally ships with for this card. */
export async function resetCardBenefits(key: string): Promise<ActionResult<null>> {
  await requireUser();
  return run(async () => {
    await resetCardProduct(await getDb(), cardKey.parse(key));
    revalidatePath('/accounts/cards', 'layout');
    return null;
  });
}

/** Gets the latest shared card list now instead of waiting for the daily refresh. */
export async function refreshSharedCardList(): Promise<ActionResult<string>> {
  await requireUser();
  return run(async () => {
    const result = await refreshSharedCards(await getDb(), { today: todayIso() });
    revalidatePath('/accounts/cards', 'layout');
    if (result === 'failed') throw new Error('Couldn’t get the shared card list. The one from before is kept; see why on this page.');
    if (result === 'off') throw new Error('The shared card list is turned off (CARD_DATA_REPO=off).');
    return result === 'unchanged' ? 'Already up to date.' : 'Updated.';
  });
}

/** Applies or dismisses what a lookup or re-check found. */
export async function decideCardUpdate(id: number, apply: boolean): Promise<ActionResult<null>> {
  const user = await requireUser();
  return run(async () => {
    const db = await getDb();
    const updateId = z.number().int().parse(id);
    if (z.boolean().parse(apply)) await applyCardUpdate(db, updateId, user.id);
    else await dismissCardUpdate(db, updateId, user.id);
    revalidatePath('/accounts/cards', 'layout');
    return null;
  });
}

/** Stops before starting a request the daily cap would refuse, so the person hears it now, not later. */
async function requireAiCallLeft(db: Db) {
  if ((await aiCallsInLastDay(db, new Date())) >= AI_DAILY_LIMIT) {
    throw new Error(`The daily limit of ${AI_DAILY_LIMIT} AI suggestions was reached. Try again tomorrow, or copy the prompt into another AI app.`);
  }
}

export async function categorize(transactionId: number, categoryId: number | null, remember: boolean) {
  return run(async () =>
    setTransactionCategory(await getDb(), id.parse(transactionId), categoryId === null ? null : id.parse(categoryId), remember),
  );
}

/** Files several transactions under one category at once, or clears it with null (bug #19). */
export async function categorizeMany(transactionIds: number[], categoryId: number | null) {
  return run(async () =>
    setTransactionsCategory(
      await getDb(),
      z.array(id).min(1).max(2000).parse(transactionIds),
      categoryId === null ? null : id.parse(categoryId),
    ),
  );
}

const costBasisInput = z
  .union([z.object({ totalCents: z.number().int() }), z.object({ shares: z.number().finite(), avgPrice: z.number().finite() })])
  .nullable();

export async function saveCostBasis(accountId: number, basis: { totalCents: number } | { shares: number; avgPrice: number } | null) {
  return run(async () => setAccountCostBasis(await getDb(), id.parse(accountId), costBasisInput.parse(basis)));
}

export async function setFlags(transactionId: number, flags: { recurring: boolean; fixedCost: boolean }, remember: boolean) {
  return run(async () =>
    setTransactionFlags(
      await getDb(),
      id.parse(transactionId),
      z.object({ recurring: z.boolean(), fixedCost: z.boolean() }).parse(flags),
      remember,
    ),
  );
}

export async function saveTransaction(
  transactionId: number,
  patch: { notes?: string; excluded?: boolean; merchant?: string },
) {
  return run(async () => updateTransaction(await getDb(), id.parse(transactionId), patch));
}

export async function addRule(match: string, categoryId: number) {
  return run(async () => createRule(await getDb(), z.string().max(100).parse(match), id.parse(categoryId)));
}

export async function removeRule(ruleId: number) {
  return run(async () => deleteRule(await getDb(), id.parse(ruleId)));
}

const categoryInput = z.object({
  name: z.string().max(60),
  kind: z.enum(['income', 'expense', 'transfer']),
  area: z.enum(AREAS),
  emoji: z.string().max(8).optional(),
  parentId: z.number().int().positive().nullable().optional(),
});

export async function addProperty(name: string) {
  return run(async () => createProperty(await getDb(), z.string().max(60).parse(name)));
}

export async function addCategory(input: z.infer<typeof categoryInput>) {
  return run(async () => createCategory(await getDb(), categoryInput.parse(input)));
}

export async function editCategory(
  categoryId: number,
  patch: { name?: string; area?: (typeof AREAS)[number]; emoji?: string },
) {
  return run(async () =>
    updateCategory(await getDb(), id.parse(categoryId), categoryInput.partial().parse(patch)),
  );
}

export async function removeCategory(categoryId: number) {
  return run(async () => deleteCategory(await getDb(), id.parse(categoryId)));
}

export async function editAccount(accountId: number, patch: { name?: string; nickname?: string | null; hidden?: boolean }) {
  return run(async () =>
    updateAccount(
      await getDb(),
      id.parse(accountId),
      z.object({ name: z.string().max(80).optional(), nickname: z.string().max(40).nullable().optional(), hidden: z.boolean().optional() }).parse(patch),
    ),
  );
}

export async function savePhoneNumber(input: string) {
  const user = await requireUser();
  return run(async () => setPhoneNumber(await getDb(), user.id, z.string().max(30).parse(input)));
}

export async function saveHoldingsSort(input: HoldingSort) {
  const user = await requireUser();
  return run(async () =>
    setHoldingsSort(await getDb(), user.id, z.object({ key: z.enum(HOLDING_SORT_KEYS), dir: z.enum(['asc', 'desc']) }).parse(input)),
  );
}

/* ---------- Mortgages you enter yourself ---------- */

const mortgageInput = z.object({
  name: z.string().max(80),
  lender: z.string().max(80).nullable(),
  ratePercent: z.number(),
  paymentCents: z.number().int(),
  escrowCents: z.number().int(),
  paymentDay: z.number().int(),
  balanceCents: z.number().int(),
  balanceDate: z.string().max(10),
  propertyId: z.number().int().positive().nullable(),
  address: z.string().max(200).nullable().optional(),
  homeValueCents: z.number().int().positive().nullable().optional(),
});

export async function refreshHomeEstimate(homeAccountId: number) {
  return run(async () => {
    if (!rentcastConfigured()) throw new Error('RentCast is not set up yet. Add RENTCAST_API_KEY in Vercel.');
    const [result] = await refreshHomeValues(await getDb(), { only: id.parse(homeAccountId), force: true });
    if (!result) return 'Already up to date today. RentCast is asked at most once a day per home.';
    if (result.limited && !result.fetched.length) {
      throw new Error(`Paused: ${RENTCAST_LIMIT} RentCast requests used in the last 31 days, to stay on the free plan.`);
    }
    if (result.error && !result.fetched.length) throw new Error(result.error);
    return result.error ? `Partly updated. ${result.error}` : 'Updated.';
  });
}

export async function chooseHomeValue(homeAccountId: number, source: 'manual' | 'rentcast' | 'county') {
  return run(async () =>
    setHomeValueSource(await getDb(), id.parse(homeAccountId), z.enum(['manual', 'rentcast', 'county']).parse(source)),
  );
}

export async function addMortgage(input: z.infer<typeof mortgageInput>) {
  return run(async () => createMortgage(await getDb(), mortgageInput.parse(input)));
}

export async function editMortgage(accountId: number, input: z.infer<typeof mortgageInput>) {
  return run(async () => updateMortgage(await getDb(), id.parse(accountId), mortgageInput.parse(input)));
}

export async function removeMortgage(accountId: number) {
  return run(async () => deleteMortgage(await getDb(), id.parse(accountId)));
}

/* ---------- Corrections to brokerage holdings ---------- */

const overrideInput = z.object({
  quantity: z.number().finite().min(0, "Shares can't be negative").nullable(),
  cost: z
    .union([
      z.object({ totalCents: z.number().int().min(0, "Cost basis can't be negative") }),
      z.object({ perShare: z.number().finite().min(0, "Cost per share can't be negative") }),
    ])
    .nullable(),
});

/** Your shares and cost basis for a holding the brokerage sends; both null puts it back to the brokerage's. */
export async function saveHoldingOverride(accountId: number, securityId: number, input: z.infer<typeof overrideInput>) {
  return run(async () => setHoldingOverride(await getDb(), id.parse(accountId), id.parse(securityId), overrideInput.parse(input)));
}

/* ---------- Holdings you enter by hand ---------- */

const manualHoldingInput = z.object({
  name: z.string().trim().min(1, 'Enter the fund or stock name').max(120),
  ticker: z.string().trim().max(20).nullable(),
  type: z.enum(['mutual fund', 'etf', 'equity', 'fixed income', 'cash']).nullable(),
  percent: z.number().gt(0, 'Enter its share of the account, more than 0%').max(100, 'A share of the account can be at most 100%'),
  shares: z.number().positive().nullable(),
});

export async function saveManualHolding(accountId: number, holdingId: number | null, input: z.infer<typeof manualHoldingInput>) {
  return run(async () => {
    const db = await getDb();
    const parsed = manualHoldingInput.parse(input);
    if (holdingId === null) await addManualHolding(db, id.parse(accountId), parsed);
    else await updateManualHolding(db, id.parse(holdingId), parsed);
  });
}

export async function removeManualHolding(holdingId: number) {
  return run(async () => deleteManualHolding(await getDb(), id.parse(holdingId)));
}

/* ---------- Income you enter by hand ---------- */

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Pick a date');
const incomeInput = z
  .object({
    name: z.string().trim().min(1, 'Give it a name, such as My paycheck').max(80),
    amountCents: z.number().int().positive('Enter the amount of each deposit').max(100_000_000_00),
    frequency: z.enum(INCOME_FREQUENCIES),
    startDate: isoDate,
    endDate: isoDate.nullable(),
    categoryId: z.number().int().positive().nullable(),
    enabled: z.boolean().optional(),
  })
  .refine((v) => v.endDate === null || v.endDate >= v.startDate, { message: 'The end date must be on or after the first deposit' });

export async function addIncomeSource(input: z.infer<typeof incomeInput>) {
  return run(async () => createIncomeSource(await getDb(), incomeInput.parse(input)));
}

export async function editIncomeSource(sourceId: number, input: z.infer<typeof incomeInput>) {
  return run(async () => updateIncomeSource(await getDb(), id.parse(sourceId), incomeInput.parse(input)));
}

export async function toggleIncomeSource(sourceId: number, enabled: boolean) {
  return run(async () => updateIncomeSource(await getDb(), id.parse(sourceId), { enabled: z.boolean().parse(enabled) }));
}

export async function toggleAllIncome(enabled: boolean) {
  return run(async () => setAllIncomeSources(await getDb(), z.boolean().parse(enabled)));
}

export async function removeIncomeSource(sourceId: number) {
  return run(async () => deleteIncomeSource(await getDb(), id.parse(sourceId)));
}

/* ---------- One-time income or spending you enter by hand (bug #29) ---------- */

const manualEntryInput = z.object({
  kind: z.enum(['income', 'expense']),
  amountCents: z.number().int().positive('Enter an amount above zero').max(100_000_000_00),
  date: isoDate,
  description: z.string().trim().min(1, 'Describe it, for example Bonus or Farmers market').max(120),
  accountId: z.number().int().nonnegative(),
  categoryId: z.number().int().positive().nullable(),
  notes: z.string().max(500).nullable().optional(),
});

export async function addManualEntry(input: z.infer<typeof manualEntryInput>) {
  const user = await requireUser();
  return run(async () => {
    const parsed = manualEntryInput.parse(input);
    const transactionId = await addManualTransaction(await getDb(), parsed, user.id);
    // A receipt still looking for its charge may be this cash purchase.
    if (parsed.kind === 'expense') after(async () => void (await checkReceipts(await getDb())));
    return transactionId;
  });
}

export async function editManualEntry(transactionId: number, input: z.infer<typeof manualEntryInput>) {
  return run(async () => updateManualTransaction(await getDb(), id.parse(transactionId), manualEntryInput.parse(input)));
}

/** The accounts the add/edit form offers, for a form opened from a transaction's sheet. */
export async function manualEntryChoices() {
  return run(async () => manualEntryAccounts(await getDb()));
}

export async function removeManualEntry(transactionId: number) {
  return run(async () => deleteManualTransaction(await getDb(), id.parse(transactionId)));
}

/* ---------- Bug reports ---------- */

const bugImageInput = z.object({ data: z.string().min(1).max(3_000_000), type: z.enum(BUG_IMAGE_TYPES) });
const bugDescription = z.string().trim().min(1, 'Describe what went wrong').max(5000);
const bugInput = z.object({
  description: bugDescription,
  page: z.string().max(500).startsWith('/').nullable(),
  images: z.array(bugImageInput).max(MAX_BUG_IMAGES),
});
/** `images` left out keeps them all; [] removes them; saved ones are {id}, new ones {data, type}. */
const bugEdit = z.object({
  description: bugDescription,
  images: z.array(z.union([bugImageInput, z.object({ id })])).max(MAX_BUG_IMAGES).optional(),
});

export async function reportBug(input: z.infer<typeof bugInput>) {
  const user = await requireUser();
  return run(async () => {
    if (!(await getFeatures(await getDb(), user.id)).has('bugReports')) throw new Error('Bug reporting is turned off.');
    return createBugReport(await getDb(), user.id, bugInput.parse(input));
  });
}

export async function editBugReport(bugId: number, input: z.infer<typeof bugEdit>) {
  const user = await requireUser();
  return run(async () => updateBugReport(await getDb(), id.parse(bugId), user.id, bugEdit.parse(input)));
}

export async function commentOnBug(bugId: number, body: string) {
  const user = await requireUser();
  return run(async () => addBugComment(await getDb(), id.parse(bugId), user.id, z.string().trim().min(1, 'Write a comment first').max(5000).parse(body)));
}

export async function removeBugComment(commentId: number) {
  const user = await requireUser();
  return run(async () => deleteBugComment(await getDb(), id.parse(commentId), user.id));
}

export async function changeBugStatus(bugId: number, status: (typeof BUG_STATUSES)[number]) {
  return run(async () => setBugStatus(await getDb(), id.parse(bugId), z.enum(BUG_STATUSES).parse(status)));
}

export async function removeBugReport(bugId: number) {
  return run(async () => deleteBugReport(await getDb(), id.parse(bugId)));
}

/* ---------- Notifications ---------- */

const subscriptionInput = z.object({
  endpoint: z.string().url().max(2000),
  keys: z.object({ p256dh: z.string().min(10).max(500), auth: z.string().min(5).max(200) }),
});

export async function enableNotifications(subscription: unknown, deviceLabel: string) {
  const user = await requireUser();
  return run(async () => {
    if (!pushConfigured()) throw new Error('Notifications are not set up on the server yet.');
    const parsed = subscriptionInput.parse(subscription);
    await savePushDevice(await getDb(), user.id, parsed, z.string().max(60).parse(deviceLabel));
  });
}

export async function disableNotifications(endpoint: string) {
  const user = await requireUser();
  return run(async () => removePushDevice(await getDb(), user.id, z.string().max(2000).parse(endpoint)));
}

/** Saves which features the signed-in person has on (Settings → Features); the rest are saved as off. */
export async function saveFeatures(on: string[]) {
  const user = await requireUser();
  return run(async () => {
    const keys = z.array(z.string().max(40)).max(50).parse(on).filter(isFeatureKey);
    const saved = await setFeatures(await getDb(), user.id, keys);
    revalidatePath('/', 'layout');
    return saved;
  });
}

export async function saveColorTheme(theme: string) {
  const user = await requireUser();
  return run(async () => {
    const key = z.string().max(20).refine(isThemeKey, 'Unknown theme').parse(theme) as ThemeKey;
    await setColorTheme(await getDb(), user.id, key);
    revalidatePath('/', 'layout');
    return key;
  });
}

/** Settings → Features: use the color theme for the app icon (browser tab, home screen) too. */
export async function saveThemeAppIcon(on: boolean) {
  const user = await requireUser();
  return run(async () => {
    await setThemeAppIcon(await getDb(), user.id, z.boolean().parse(on));
    revalidatePath('/', 'layout');
    return on;
  });
}

export async function saveAlertPreferences(prefs: {
  largeChargeDollars: number | null;
  review: boolean;
  connections: boolean;
  newTransactions: boolean;
  weekAhead: boolean;
}) {
  const user = await requireUser();
  return run(async () => {
    const parsed = z
      .object({
        largeChargeDollars: z.number().min(1).max(1_000_000).nullable(),
        review: z.boolean(),
        connections: z.boolean(),
        newTransactions: z.boolean(),
        weekAhead: z.boolean(),
      })
      .parse(prefs);
    await saveNotificationPrefs(await getDb(), user.id, {
      largeChargeCents: parsed.largeChargeDollars === null ? null : Math.round(parsed.largeChargeDollars * 100),
      review: parsed.review,
      connections: parsed.connections,
      newTransactions: parsed.newTransactions,
      weekAhead: parsed.weekAhead,
    });
  });
}

/** Sends this week's expected transactions now, instead of waiting for Sunday. */
export async function sendWeekAheadNow() {
  const user = await requireUser();
  return run(async () => {
    const db = await getDb();
    const today = todayIso();
    const notice = weekAheadNotice(await upcomingPredictions(db, 7, today), today);
    if (!notice) throw new Error('Tally does not expect any transactions this week.');
    return notifyUser(db, user.id, { ...notice, tag: `week-now-${Date.now()}` });
  });
}

export async function readNotification(notificationId: number, read = true) {
  const user = await requireUser();
  return run(async () => markNotificationRead(await getDb(), user.id, id.parse(notificationId), z.boolean().parse(read)));
}

export async function readAllNotifications() {
  const user = await requireUser();
  return run(async () => markAllNotificationsRead(await getDb(), user.id));
}

/* ---------- Upcoming ---------- */

export async function stopUpcoming(input: { key: string; label: string; amountCents: number }) {
  return run(async () =>
    stopPrediction(
      await getDb(),
      z.object({ key: z.string().min(3).max(300), label: z.string().min(1).max(300), amountCents: z.number().int() }).parse(input),
    ),
  );
}

export async function resumeUpcoming(key: string) {
  return run(async () => resumePrediction(await getDb(), z.string().min(3).max(300).parse(key)));
}

export async function sendTestNotification() {
  const user = await requireUser();
  return run(async () => {
    const delivered = await sendToUser(await getDb(), user.id, {
      title: 'Tally notifications are on',
      body: 'You will hear about new transactions, large charges, the week ahead and banks that need you.',
      url: '/settings',
      tag: 'test',
    });
    if (delivered === 0) throw new Error('No device of yours is set up for notifications yet.');
    return delivered;
  });
}

/* ---------- Plaid ---------- */

/** Plaid's connect window closed with an error: keep the details so it can be looked into. */
export async function reportLinkExit(details: {
  errorCode: string | null;
  errorType: string | null;
  message: string | null;
  institution: string | null;
  status: string | null;
  requestId: string | null;
  linkSessionId: string | null;
}) {
  await requireUser();
  const clean = Object.fromEntries(
    Object.entries(details).map(([k, v]) => [k, typeof v === 'string' ? v.slice(0, 200) : null]),
  );
  await recordEvent(
    await getDb(),
    'plaid-link',
    `${clean.institution ?? 'A bank'}: ${clean.message ?? clean.errorCode ?? 'connection closed'}`,
    clean,
  );
}

const summarize = (results: SyncResult[]): string => {
  const failed = results.filter((r) => !r.ok);
  const added = results.reduce((sum, r) => sum + r.added, 0);
  const parts = [
    results.length === 0
      ? 'No accounts are connected yet.'
      : `Up to date. ${added} new transaction${added === 1 ? '' : 's'}.`,
  ];
  for (const f of failed) if (f.message) parts.push(f.message);
  return parts.join(' ');
};

export async function syncNow() {
  return run(async () => {
    if (!plaidConfigured()) return 'Plaid is not set up yet, so there is nothing to refresh.';
    return summarize(await syncAllAndNotify(await getDb(), getPlaid()));
  });
}

export async function createLinkToken(kind: 'banking' | 'investments', itemId?: number) {
  const user = await requireUser();
  try {
    const plaid = getPlaid();
    const accessToken = itemId ? await accessTokenFor(await getDb(), id.parse(itemId)) : undefined;
    // Only send phone number for new connections, not for updates/reconnect.
    // Plaid already knows the Item in update mode, so the returning-user lookup adds nothing
    // and causes repeated verification prompts in each new Link session.
    const phoneNumber = accessToken ? null : await getPhoneNumber(await getDb(), user.id);
    const token = await plaid.createLinkToken({ userId: user.id, kind, accessToken, phoneNumber });
    return { ok: true as const, data: token };
  } catch (error) {
    console.error('Could not start Plaid', error);
    return { ok: false as const, error: error instanceof Error ? error.message : 'Could not start Plaid' };
  }
}

export async function finishLink(publicToken: string, kind: 'banking' | 'investments') {
  return run(async () => {
    const result = await connectItem(await getDb(), getPlaid(), z.string().min(5).parse(publicToken), kind);
    return result.ok
      ? `Connected ${result.institution}. ${kind === 'investments' ? `${result.holdings} holdings` : `${result.added} transactions`} imported.`
      : (result.message ?? 'Connected, but the first refresh failed. Try Refresh.');
  });
}

export async function finishReconnect(itemId: number) {
  return run(async () => {
    const result = await syncItem(await getDb(), getPlaid(), id.parse(itemId));
    after(async () => void (await checkReceipts(await getDb())));
    return summarize([result]);
  });
}

export async function disconnect(itemId: number) {
  return run(async () => disconnectItem(await getDb(), getPlaid(), id.parse(itemId)));
}

const cents = z.number().int().min(-1_000_000_000_00).max(1_000_000_000_00);
const pctField = z.number().min(-50).max(100);
const forecastPlan = z.object({
  currentAge: z.number().int().min(0).max(120).nullable(),
  retireAge: z.number().int().min(0).max(120),
  years: z.number().int().min(1).max(80),
  investReturnPct: pctField,
  homeGrowthPct: pctField,
  raisePct: pctField,
  inflationPct: pctField,
  retireSpendingPct: z.number().min(0).max(300),
  jobIncomeCents: cents.nullable(),
  otherIncomeCents: cents.nullable(),
  spendingCents: cents.nullable(),
  events: z
    .array(
      z.object({
        id: z.string().max(40),
        label: z.string().trim().min(1).max(80),
        year: z.number().int().min(1900).max(2200),
        kind: z.enum(['once', 'monthly']),
        amountCents: cents,
        endYear: z.number().int().min(1900).max(2200).nullable(),
      }),
    )
    .max(50),
});

export async function saveForecast(plan: z.infer<typeof forecastPlan>) {
  return run(async () => savePlan(await getDb(), forecastPlan.parse(plan)));
}

/* ---------- Filling gaps from a report (another app's export) ---------- */

const reportText = z.string().min(1, 'Choose the export file').max(3_500_000, 'That file is too large');
const importOptions = z.object({
  mapping: z.record(z.string(), z.union([z.number().int().positive(), z.literal('new'), z.literal('skip')])).optional(),
  includeInRange: z.boolean().optional(),
});

/** The dry run: what would be added, per account. Changes nothing. */
export async function previewReportImport(text: string, options: z.infer<typeof importOptions>) {
  return ask('report-import', async () => planReportImport(await getDb(), reportText.parse(text), importOptions.parse(options)));
}

export async function runReportImport(text: string, options: z.infer<typeof importOptions>) {
  return run(async () => {
    const result = await applyReportImport(await getDb(), reportText.parse(text), importOptions.parse(options));
    return { inserted: result.inserted, created: result.created };
  });
}

export async function removeReportImport() {
  return run(async () => undoReportImport(await getDb()));
}

/* ---------- Saved report views ---------- */

export async function saveReportView(name: string, query: string) {
  return run(async () =>
    saveReport(await getDb(), z.string().trim().min(1, 'Name the report').max(60).parse(name), z.string().max(2000).parse(query)),
  );
}

export async function removeReportView(reportId: number) {
  return run(async () => deleteSavedReport(await getDb(), id.parse(reportId)));
}

/* ---------- Investment watch (Home) ---------- */

export async function addWatchSymbol(symbol: string) {
  return run(async () => addToWatchlist(await getDb(), (await requireUser()).id, z.string().min(1).max(20).parse(symbol)));
}

export async function removeWatchSymbol(symbol: string) {
  return run(async () => removeFromWatchlist(await getDb(), (await requireUser()).id, z.string().min(1).max(20).parse(symbol)));
}

export async function saveWatchOrder(list: string, symbols: string[]) {
  return run(async () =>
    setWatchOrder(await getDb(), (await requireUser()).id, z.enum(WATCH_LISTS).parse(list), z.array(z.string().min(1).max(20)).max(200).parse(symbols)),
  );
}

/* ---------- Statements for accounts Plaid can't connect ---------- */

const statementRow = z.object({
  key: z.string().min(1).max(300),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  description: z.string().max(500),
  rawCents: z.number().int().min(-1_000_000_000_00).max(1_000_000_000_00),
  category: z.string().max(200),
});
/** A statement as `readStatementFile` returned it. */
const statementInput = z.object({
  format: z.enum(['csv', 'ofx', 'pdf']),
  rows: z.array(statementRow).max(20_000),
  unreadable: z.number().int().min(0),
  balanceCents: z.number().int().nullable(),
  balanceDate: z.string().nullable(),
  chargesPositive: z.boolean(),
});
const statementOptions = z.object({
  chargesPositive: z.boolean().optional(),
  balanceCents: z.number().int().min(0).max(1_000_000_000_00).nullable().optional(),
});

/**
 * Reads an uploaded statement (PDF, CSV, QFX or OFX) once, on the server, and returns what's in it.
 * The file is never saved: only this result is kept, with the import.
 */
export async function readStatementFile(form: FormData) {
  return ask('statement-import', async () => {
    const file = form.get('file');
    if (!(file instanceof File)) throw new Error('Choose the statement file');
    const statement = await extractStatement(file.name, new Uint8Array(await file.arrayBuffer()));
    return { fileName: file.name, statement };
  });
}

/** The dry run for one account's statement. Changes nothing. */
export async function previewStatementImport(accountId: number, statement: z.infer<typeof statementInput>, options: z.infer<typeof statementOptions>) {
  return ask('statement-import', async () =>
    planStatementImport(await getDb(), id.parse(accountId), statementInput.parse(statement), statementOptions.parse(options)),
  );
}

export async function runStatementImport(
  accountId: number,
  fileName: string,
  statement: z.infer<typeof statementInput>,
  options: z.infer<typeof statementOptions>,
) {
  const user = await requireUser();
  return run(async () => {
    const result = await applyStatementImport(await getDb(), id.parse(accountId), statementInput.parse(statement), {
      ...statementOptions.parse(options),
      fileName: z.string().max(300).parse(fileName),
      userId: user.id,
    });
    // A statement's charges may be the ones scanned receipts are waiting for (bug #23).
    if (result.inserted > 0) after(async () => void (await checkReceipts(await getDb())));
    return { inserted: result.inserted, balanceCents: result.balanceCents };
  });
}

export async function removeStatementImport(accountId: number) {
  return run(async () => undoStatementImport(await getDb(), id.parse(accountId)));
}

const manualAccountInput = z.object({
  name: z.string().trim().min(1, 'Give the account a name').max(80),
  institutionName: z.string().trim().max(80).nullable(),
  mask: z.string().trim().max(20).nullable(),
  type: z.enum(MANUAL_ACCOUNT_TYPES),
});

export async function createManualAccount(input: z.infer<typeof manualAccountInput>) {
  return run(async () => addManualAccount(await getDb(), manualAccountInput.parse(input)));
}

/* ---------- Receipts (bug #17) ---------- */

/**
 * Reads an uploaded receipt (photo or PDF) once, on the server; the file is never saved. When
 * Gemini isn't set up, a photo comes back as `needsOcr` and the page reads it in the browser.
 */
export async function readReceipt(form: FormData) {
  return ask('receipt', async () => {
    const file = form.get('file');
    if (!(file instanceof File)) throw new Error('Choose a photo or PDF of the receipt');
    return readReceiptFile(await getDb(), file.name, file.type, new Uint8Array(await file.arrayBuffer()));
  });
}

/** Text read from a receipt photo in the browser, into lines with suggested categories. */
export async function readReceiptText(text: string) {
  return ask('receipt', async () => draftFromText(await getDb(), z.string().max(50_000).parse(text), 'ocr'));
}

const receiptLookup = z.object({
  totalCents: z.number().int().min(0).max(100_000_000),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable(),
  merchant: z.string().max(200).nullable(),
});

/** Card and bank charges the receipt could be, best first. */
export async function findReceiptMatches(input: z.infer<typeof receiptLookup>) {
  return ask('receipt', async () => receiptMatches(await getDb(), receiptLookup.parse(input)));
}

const receiptInput = z.object({
  transactionId: id.nullable(),
  merchant: z.string().trim().max(200).nullable(),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable(),
  totalCents: z.number().int().min(1, 'Enter the receipt total').max(100_000_000),
  taxCents: z.number().int().min(-100_000_000).max(100_000_000),
  readBy: z.enum(['gemini', 'ocr', 'pdf', 'manual']),
  fileName: z.string().max(300).nullable(),
  rawText: z.string().max(20_000).nullable(),
  items: z
    .array(
      z.object({
        description: z.string().trim().min(1, 'Every line needs a description').max(200),
        amountCents: z.number().int().min(-100_000_000).max(100_000_000),
        categoryId: id.nullable(),
      }),
    )
    .min(1, 'Add at least one item')
    .max(300),
});

/**
 * Saves the checked receipt and splits the chosen transaction by its categories. Without one, it
 * answers at once and Tally looks for the charge in the background (now, then after every refresh
 * for up to 3 days), so you never wait on the screen (bug #23).
 */
export async function saveReceiptItems(input: z.infer<typeof receiptInput>) {
  const user = await requireUser();
  return run(async () => {
    const saved = await saveReceipt(await getDb(), { ...receiptInput.parse(input), userId: user.id });
    if (input.transactionId === null) after(async () => void (await checkReceipts(await getDb())));
    return saved;
  });
}

/** Looks for a receipt's charge again, for another 3 days, after Tally gave up on it. */
export async function keepLookingForReceipt(receiptId: number) {
  return run(async () => {
    await keepLooking(await getDb(), id.parse(receiptId));
    after(async () => void (await checkReceipts(await getDb())));
  });
}

/** Matches a saved receipt to a transaction and splits it. */
export async function linkReceipt(receiptId: number, transactionId: number) {
  return run(async () => matchReceipt(await getDb(), id.parse(receiptId), id.parse(transactionId)));
}

export async function removeReceipt(receiptId: number) {
  return run(async () => deleteReceipt(await getDb(), id.parse(receiptId)));
}

/** How a split transaction is divided, for its sheet. */
export async function transactionSplitDetail(transactionId: number) {
  return ask('receipt', async () => (await splitsFor(await getDb(), [id.parse(transactionId)])).get(transactionId) ?? []);
}

/* ---------- Ask Tally (Settings → Features) ---------- */

const tallyChoices = z.object({
  targets: z.array(z.string().max(300)).max(20).optional(),
  exclude: z.array(z.string().max(40)).max(MAX_TARGETS).optional(),
  kind: z.enum(['income', 'expense']).optional(),
  amountCents: z.number().int().positive('Enter an amount above zero').max(100_000_000_00).optional(),
  date: isoDate.optional(),
  description: z.string().trim().min(1, 'Describe it').max(120).optional(),
  accountId: z.number().int().nonnegative().optional(),
  categoryId: z.number().int().positive().nullable().optional(),
  frequency: z.enum(INCOME_FREQUENCIES).optional(),
});

/** A sentence → cards to confirm. Changes nothing, so the page isn't refreshed. */
export async function askTally(text: string) {
  const user = await requireUser();
  return ask('assistant', async () =>
    askTallyFor(await getDb(), user.id, z.string().max(MAX_TEXT, 'That’s too long; try a shorter sentence').parse(text), geminiConfigured() ? geminiJson : null),
  );
}

/** A card worked out again with what was picked on it. */
export async function refineTallyCard(requestId: number, choices: z.infer<typeof tallyChoices>) {
  const user = await requireUser();
  return ask('assistant', async () => refineTally(await getDb(), user.id, id.parse(requestId), tallyChoices.parse(choices)));
}

export async function confirmTallyCard(requestId: number, choices: z.infer<typeof tallyChoices>) {
  const user = await requireUser();
  return run(async () => {
    const applied = await confirmTally(await getDb(), user.id, id.parse(requestId), tallyChoices.parse(choices));
    // A receipt still looking for its charge may be this cash purchase.
    if (applied.followUp === 'receipts') after(async () => void (await checkReceipts(await getDb())));
    return { result: applied.result, canUndo: applied.canUndo };
  });
}

export async function undoTallyChange(requestId: number) {
  const user = await requireUser();
  return run(async () => undoTally(await getDb(), user.id, id.parse(requestId)));
}

export async function cancelTallyCards(requestIds: number[]) {
  const user = await requireUser();
  return ask('assistant', async () => cancelTally(await getDb(), user.id, z.array(id).max(10).parse(requestIds)));
}

export async function recentTallyChanges() {
  const user = await requireUser();
  return ask('assistant', async () => recentTally(await getDb(), user.id));
}
