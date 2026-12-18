import { and, countDistinct, desc, eq, gt, inArray } from 'drizzle-orm';
import type { Db } from '@/db';
import { assistantRequests } from '@/db/schema';
import { todayIso } from '@/lib/format';
import { pagesForPrompt } from '@/lib/agent/pages';
import { nothingChanged } from '@/lib/assistant/retry';
import { assistantPrompt, AI_SCHEMA, draftsFromAi, draftShape, fillFromSentence, readCategorize, readDelete, readEntry, readsAsOneEntry, TOOL_FEATURE, type Draft, type ToolName } from '@/lib/assistant/draft';
import { FEATURES, type FeatureKey } from '@/lib/features';
import { AiFailure } from '../ai';
import { getFeatures } from '../mutations';
import { addEntry, deleteEntry, editEntry } from './entries';
import { addIncomeSource, editIncomeSource, resumeUpcoming, stopUpcoming } from './income';
import { accountText, entryAccountsOf, fileableCategories } from './shared';
import { addHolding, chooseHomeValue, editForecast, editMortgage, setCostBasis, setHolding } from './money';
import { addAccount, addCategory, addProperty, editAccount, renameCategory, reportBug, unwatchSymbol, watchSymbol } from './setup';
import { addRule, setCategory, setFlags, updateDetails } from './transactions';
import type { Applied, Card, Choices, Ctx, Resolved, Tool } from './types';
import { listIncomeSources } from '../income';

export type { Card, Choices, Proposal, Reply } from './types';

/**
 * Ask Tally (Settings → Features): a sentence such as "income of $400 on Nov 20" becomes cards to
 * confirm. Gemini only says which action and copies the person's words; everything else (dates,
 * which rows, checks) is worked out here, and nothing changes until a card is confirmed, through
 * the same code the forms use. Each confirmed change keeps what it replaced, for Undo.
 */

/** Sentences read by Gemini per person per 24 hours. The built-in reader isn't counted. */
export const ASSISTANT_DAILY_LIMIT = 50;
/** Longest sentence accepted. */
export const MAX_TEXT = 500;

/** Reads a prompt with Gemini and returns its JSON; null when Gemini isn't set up. */
export type Reader = ((prompt: string, schema: object) => Promise<unknown>) | null;

type AnyTool = Tool<Draft, unknown>;
// `satisfies` catches an action with no tool; the cast lets each tool keep its own draft type.
const TOOLS = ({
  addEntry,
  editEntry,
  deleteEntry,
  addIncomeSource,
  editIncomeSource,
  setCategory,
  addRule,
  setFlags,
  updateTransaction: updateDetails,
  stopUpcoming,
  resumeUpcoming,
  editMortgage,
  setHolding,
  addHolding,
  setCostBasis,
  chooseHomeValue,
  editForecast,
  addCategory,
  addProperty,
  renameCategory,
  editAccount,
  addAccount,
  watchSymbol,
  unwatchSymbol,
  reportBug,
} satisfies Record<Exclude<ToolName, 'reply'>, unknown>) as unknown as Record<Exclude<ToolName, 'reply'>, AnyTool>;

/** Said when the built-in reader can't make a card. Questions never get here: they're answered (askAnything). */
export const BUILT_IN_HELP =
  'Without Gemini I can add one-time income or spending (“income of $400 on Nov 20”, “spent $35 at the farmers market yesterday”), file a charge under a category (“categorize the Costco charge as Groceries”) and delete an entry you added (“delete the Farmers market entry”). For other changes, use the page’s own form. You can also ask me questions, like “What’s my net worth?”';

/** Ask Tally runs on its own or inside the Tally agent's chat (bug #35), so either feature lets it work. */
async function requireFeature(db: Db, userId: string) {
  const on = await getFeatures(db, userId);
  if (!on.has('assistant') && !on.has('agent')) throw new Error('Ask Tally is turned off. Turn it on in Settings → Features.');
}

const context = (db: Db, userId: string, today: string): Ctx => ({ db, userId, today, memo: new Map() });

/** Actions this person can't use because their feature is off (Forecast, Investment watch …). */
async function offTools(ctx: Ctx): Promise<Set<ToolName>> {
  const on = await getFeatures(ctx.db, ctx.userId);
  return new Set((Object.entries(TOOL_FEATURE) as [ToolName, FeatureKey][]).filter(([, f]) => !on.has(f)).map(([t]) => t));
}

const featureLabel = (key: FeatureKey) => FEATURES.find((f) => f.key === key)?.label ?? key;

/** Gemini sentences this person sent in the last 24 hours (one sentence can give several cards). */
export async function sentencesInLastDay(db: Db, userId: string, now = new Date()): Promise<number> {
  const since = new Date(now.getTime() - 24 * 60 * 60 * 1000);
  const [row] = await db
    .select({ n: countDistinct(assistantRequests.createdAt) })
    .from(assistantRequests)
    .where(and(eq(assistantRequests.userId, userId), eq(assistantRequests.via, 'gemini'), gt(assistantRequests.createdAt, since)));
  return row?.n ?? 0;
}

/**
 * The built-in reader's card, for when Gemini isn't there: one plain income or expense, filing a
 * charge under a category, or deleting one entry added by hand. Null for anything else.
 */
const builtInEntry = (text: string): Draft | null => readDelete(text) ?? (readsAsOneEntry(text) ? readEntry(text) : null) ?? readCategorize(text);

async function understand(ctx: Ctx, text: string, reader: Reader, now: Date): Promise<{ drafts: Draft[]; via: 'gemini' | 'built-in' }> {
  const builtIn = (): Draft[] => {
    const entry = builtInEntry(text);
    return [entry ?? { tool: 'reply', text: BUILT_IN_HELP }];
  };
  if (!reader) return { drafts: builtIn(), via: 'built-in' };
  if ((await sentencesInLastDay(ctx.db, ctx.userId, now)) >= ASSISTANT_DAILY_LIMIT) {
    const entry = builtInEntry(text);
    if (entry) return { drafts: [entry], via: 'built-in' };
    throw new Error(`Ask Tally has read ${ASSISTANT_DAILY_LIMIT} requests with Gemini in the last day. Try again tomorrow, or use the forms.`);
  }
  const [accounts, categories, sources] = await Promise.all([entryAccountsOf(ctx), fileableCategories(ctx), listIncomeSources(ctx.db)]);
  const prompt = assistantPrompt(text, {
    today: ctx.today,
    offTools: await offTools(ctx),
    accounts: accounts.map(accountText),
    categories: categories.map((c) => ({ id: c.id, label: c.label, kind: c.kind })),
    incomeSources: sources.map((s) => s.name),
    pages: pagesForPrompt(await getFeatures(ctx.db, ctx.userId)),
  });
  try {
    const answered = draftsFromAi(await reader(prompt, AI_SCHEMA));
    // Field names only, never values, so the log shows what Gemini understood.
    console.log(`Ask Tally read: ${draftShape(answered) || 'nothing'}`);
    const drafts = fillFromSentence(answered, text);
    return { drafts: drafts.length ? drafts : [{ tool: 'reply', text: 'I didn’t catch what to change. Try “income of $400 on Nov 20”.' }], via: 'gemini' };
  } catch (error) {
    // Gemini down or slow: the common case still works without it.
    const entry = builtInEntry(text);
    if (entry) return { drafts: [entry], via: 'built-in' };
    // Anything else fails honestly, so it can be sent again; nothing is guessed (QA 2026-12-18).
    const failure = error instanceof AiFailure ? error : new AiFailure('Could not reach Gemini. Try again in a moment.', 'offline');
    throw new AiFailure(nothingChanged(failure.kind, failure.message), failure.kind);
  }
}

async function cardFor(ctx: Ctx, requestId: number, draft: Draft, choices: Choices): Promise<{ card: Card; resolved: Resolved<unknown> | null }> {
  if (draft.tool === 'reply') return { card: { requestId, tool: 'reply', reply: { text: draft.text } }, resolved: null };
  const feature = TOOL_FEATURE[draft.tool];
  if (feature && (await offTools(ctx)).has(draft.tool)) {
    return { card: { requestId, tool: draft.tool, reply: { text: `${featureLabel(feature)} is turned off. Turn it on in Settings → Features first.`, href: '/settings', linkLabel: 'Open Settings' } }, resolved: null };
  }
  const resolved = await TOOLS[draft.tool].resolve(ctx, draft, choices);
  if ('reply' in resolved) return { card: { requestId, tool: draft.tool, reply: resolved.reply }, resolved };
  return { card: { requestId, tool: draft.tool, proposal: resolved.proposal }, resolved };
}

/** What a sentence asks for, read by Gemini or the built-in reader. Changes nothing and saves nothing. */
export async function readRequest(db: Db, userId: string, text: string, reader: Reader, today = todayIso(), now = new Date()) {
  await requireFeature(db, userId);
  const sentence = text.trim().slice(0, MAX_TEXT);
  if (!sentence) throw new Error('Type a question or what to change, for example “income of $400 on Nov 20”.');
  const { drafts, via } = await understand(context(db, userId, today), sentence, reader, now);
  return { sentence, drafts, via };
}

/** Gemini read the sentence as a question about their money, not a change (it's answered instead). */
export const isQuestion = (drafts: Draft[]) => drafts.length > 0 && drafts.every((d) => d.tool === 'reply' && d.question);

/** A sentence → cards to confirm. Saves one row per card; changes nothing else. */
export async function askTally(db: Db, userId: string, text: string, reader: Reader, today = todayIso(), now = new Date()): Promise<Card[]> {
  const { sentence, drafts, via } = await readRequest(db, userId, text, reader, today, now);
  return cardsFor(db, userId, sentence, drafts, via, today);
}

/** The cards for what was read. Saves one row per card; changes nothing else. */
export async function cardsFor(db: Db, userId: string, sentence: string, drafts: Draft[], via: 'gemini' | 'built-in', today = todayIso()): Promise<Card[]> {
  const ctx = context(db, userId, today);
  const rows = await db
    .insert(assistantRequests)
    .values(drafts.map((d) => ({ userId, text: sentence, via, tool: d.tool, draft: d, status: d.tool === 'reply' ? ('reply' as const) : ('proposed' as const) })))
    .returning({ id: assistantRequests.id });
  const cards: Card[] = [];
  for (const [i, draft] of drafts.entries()) {
    const { card } = await cardFor(ctx, rows[i]!.id, draft, {});
    if ('reply' in card && card.tool !== 'reply') await db.update(assistantRequests).set({ status: 'reply' }).where(eq(assistantRequests.id, rows[i]!.id));
    cards.push(card);
  }
  return cards;
}

/**
 * Keeps a question Ask Tally answered, so a Gemini answer counts toward the daily limit like a change
 * does. Nothing to confirm: its status is 'reply'.
 */
export async function recordQuestion(db: Db, userId: string, sentence: string, via: 'gemini' | 'built-in', answer: string) {
  await db.insert(assistantRequests).values({ userId, text: sentence.slice(0, MAX_TEXT), via, tool: 'reply', draft: { tool: 'reply', text: answer.slice(0, 2000), question: true }, status: 'reply' });
}

async function ownRequest(db: Db, userId: string, requestId: number) {
  const [row] = await db
    .select()
    .from(assistantRequests)
    .where(and(eq(assistantRequests.id, requestId), eq(assistantRequests.userId, userId)));
  if (!row) throw new Error('That request is gone. Ask again.');
  return row;
}

/** The card worked out again with what was picked or typed on it (a row to change, a category …). */
export async function refineTally(db: Db, userId: string, requestId: number, choices: Choices, today = todayIso()): Promise<Card> {
  await requireFeature(db, userId);
  const row = await ownRequest(db, userId, requestId);
  if (row.status !== 'proposed') throw new Error('That card is already done.');
  return (await cardFor(context(db, userId, today), row.id, row.draft as Draft, choices)).card;
}

/**
 * Makes the change on a card. Everything is looked up and checked again first, so a card left open
 * while the data changed can't save something stale; a second tap does nothing.
 */
export async function confirmTally(db: Db, userId: string, requestId: number, choices: Choices, today = todayIso()): Promise<Applied & { canUndo: boolean }> {
  await requireFeature(db, userId);
  const row = await ownRequest(db, userId, requestId);
  if (row.status !== 'proposed') throw new Error(row.status === 'confirmed' ? 'That change was already made.' : 'That card is closed. Ask again.');
  const draft = row.draft as Draft;
  if (draft.tool === 'reply') throw new Error('There’s nothing to confirm.');
  const ctx = context(db, userId, today);
  const feature = TOOL_FEATURE[draft.tool];
  if (feature && (await offTools(ctx)).has(draft.tool)) throw new Error(`${featureLabel(feature)} is turned off. Turn it on in Settings → Features first.`);
  const resolved = await TOOLS[draft.tool].resolve(ctx, draft, choices);
  if ('reply' in resolved) throw new Error(resolved.reply.text);
  if (!resolved.proposal.ready || resolved.args === undefined) throw new Error(resolved.proposal.missing ?? 'Something is still missing on the card.');
  // Claim the card first, so a double tap can't make the change twice.
  const [claimed] = await db
    .update(assistantRequests)
    .set({ status: 'confirmed', doneAt: new Date() })
    .where(and(eq(assistantRequests.id, row.id), eq(assistantRequests.status, 'proposed')))
    .returning({ id: assistantRequests.id });
  if (!claimed) throw new Error('That change was already made.');
  try {
    const applied = await TOOLS[draft.tool].apply(ctx, resolved.args);
    await db.update(assistantRequests).set({ undo: applied.undo, result: applied.result }).where(eq(assistantRequests.id, row.id));
    return { ...applied, canUndo: applied.undo !== null && Boolean(TOOLS[draft.tool].undo) };
  } catch (error) {
    await db.update(assistantRequests).set({ status: 'proposed', doneAt: null }).where(eq(assistantRequests.id, row.id));
    throw error;
  }
}

/** Puts back what a confirmed card changed. */
export async function undoTally(db: Db, userId: string, requestId: number, today = todayIso()): Promise<string> {
  await requireFeature(db, userId);
  const row = await ownRequest(db, userId, requestId);
  const draft = row.draft as Draft;
  if (row.status !== 'confirmed' || row.undo === null || draft.tool === 'reply') throw new Error('That change can’t be undone.');
  const tool = TOOLS[draft.tool];
  if (!tool.undo) throw new Error('That change can’t be undone.');
  const [claimed] = await db
    .update(assistantRequests)
    .set({ status: 'undone', doneAt: new Date() })
    .where(and(eq(assistantRequests.id, row.id), eq(assistantRequests.status, 'confirmed')))
    .returning({ id: assistantRequests.id });
  if (!claimed) throw new Error('That change was already undone.');
  try {
    return await tool.undo(context(db, userId, today), row.undo as never);
  } catch (error) {
    await db.update(assistantRequests).set({ status: 'confirmed' }).where(eq(assistantRequests.id, row.id));
    throw error;
  }
}

export async function cancelTally(db: Db, userId: string, requestIds: number[]) {
  if (!requestIds.length) return;
  await db
    .update(assistantRequests)
    .set({ status: 'cancelled', doneAt: new Date() })
    .where(and(inArray(assistantRequests.id, requestIds), eq(assistantRequests.userId, userId), eq(assistantRequests.status, 'proposed')));
}

/** This person's last few changes through Ask Tally, newest first, with Undo where it still applies. */
export async function recentTally(db: Db, userId: string, limit = 5) {
  const rows = await db
    .select()
    .from(assistantRequests)
    .where(and(eq(assistantRequests.userId, userId), inArray(assistantRequests.status, ['confirmed', 'undone'])))
    .orderBy(desc(assistantRequests.doneAt), desc(assistantRequests.id))
    .limit(limit);
  return rows.map((r) => ({
    id: r.id,
    text: r.text,
    result: r.result ?? '',
    undone: r.status === 'undone',
    canUndo: r.status === 'confirmed' && r.undo !== null,
    doneAt: (r.doneAt ?? r.createdAt).toISOString(),
  }));
}
export type RecentChange = Awaited<ReturnType<typeof recentTally>>[number];
