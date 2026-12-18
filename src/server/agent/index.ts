import type { Db } from '@/db';
import type { AgentEvent } from '@/lib/agent/events';
import { builtInPlan, prefetchTools, type ToolCall } from '@/lib/agent/intent';
import { pagesForPrompt } from '@/lib/agent/pages';
import type { Panel } from '@/lib/agent/panels';
import { repeatFilter, withoutRepeats, withoutSaid } from '@/lib/agent/said';
import type { FeatureKey } from '@/lib/features';
import { longDate, todayIso } from '@/lib/format';
import type { Card, Reader } from '../assistant';
import { AiFailure } from '../ai';
import { getFeatures } from '../mutations';
import type { QuoteSource } from '../quotes';
import { addMessage, AGENT_DAILY_LIMIT, chatMessages, geminiAnswersInLastDay, HISTORY_TURNS, ownChat, startChat, type Step } from './chats';
import type { AgentModel, Content, Part } from './gemini';
import { geminiTools, toolNamed, toolOff, type AgentCtx, type ToolResult } from './tools';

export { latestChatId, chatMessages, type ChatMessage } from './chats';

/**
 * The Tally agent (bug #35, Settings → Features, off by default): a question about the household's
 * money becomes a short answer plus pieces of the pages it's about. Gemini picks which tools to call
 * and writes the answer; the tools only read, through the pages' own functions. Without Gemini (or
 * when it fails or the daily limit is used up) a built-in reader picks the tools and each tool's own
 * one-line summary is the answer.
 */

export const MAX_QUESTION = 500;
/** Rounds of tool calls before Gemini must answer. */
export const MAX_ROUNDS = 4;
/** Tool calls run in one round, at most. */
const MAX_CALLS = 5;

export function agentSystemPrompt(today: string, name: string | null, features: ReadonlySet<string> = new Set()) {
  return [
    `You are Tally, the money assistant inside Tally, a household finance app${name ? `, talking with ${name}` : ''}. Today is ${longDate(today)} (${today}).`,
    'Answer questions about this household’s own money. Never guess a number: call the tools, several at once when the question needs them, and use their numbers exactly as written.',
    'The screen already shows a panel for every tool you call, so do not list every number. Lead with the answer in 2 to 5 short sentences (or a short list): what stands out, how it compares, and one practical idea when it helps.',
    'For anything that adds or changes data, call make_change with the person’s own words, then tell them to check the card and tap Confirm. Never say a change was made.',
    'You are not a licensed financial advisor. On investments you may point out things like concentration, cash share or how they compare with the S&P 500, but do not tell them to buy or sell a particular security.',
    'Percentages in the facts carry their sign (+8.2%, -24.0%): write “down 24.0%” or “-24.0%”, never “down -24.0%”.',
    'Never add, subtract or net amounts yourself: quote totals exactly as the facts give them (a mortgage is never taken off a home’s value). Some tools’ facts have a `note` that Tally already put its own sentence in the answer (net worth, a search’s two totals): that sentence is above your words, so do not say it or its figures again, in any wording; add only what else the question asks.',
    'Amounts owed (liabilities, debts, balances owed) are positive amounts: write “$1,200.00 owed” or “liabilities of $1,200.00”, never “-$1,200.00” and never “subtracting -$1,200.00”. Amounts with a sign (+$120.00, -$40.00) are changes: write “down $40.00”, never “down -$40.00”.',
    'Say what each number covers: the period (e.g. “December so far, Dec 1–17”) and where it comes from (e.g. “from Cash flow”, “from your account balances”), as the facts give them.',
    pagesForPrompt(features),
    'If a question is not about their money or Tally, say briefly what you can help with. Plain words, US dollars, **bold** only for the key number or two, no headings.',
  ].join('\n');
}

export type AgentDeps = {
  /** Gemini, or null when it isn't set up. */
  model: AgentModel | null;
  quotes: QuoteSource;
  /** Ask Tally's reader, for make_change. */
  reader: Reader;
  today?: string;
  now?: Date;
  /** First name, for the greeting in the prompt. */
  name?: string | null;
};

/** What one answer gathered: its words, the page pieces and any Ask Tally cards. */
export type Outcome = {
  text: string;
  panels: Panel[];
  cards: Card[];
  cardIds: number[];
  steps: Step[];
  via: 'gemini' | 'built-in';
  note?: string;
  ran: Set<string>;
  briefs: Map<string, string>;
  /** Sentences Tally wrote into the answer itself (a tool's `say`), so every path words them the same. */
  said: string[];
};

/** Runs tools, telling the chat each step, and gathers what they showed. */
function toolRunner(ctx: AgentCtx, emit: (e: AgentEvent) => void, outcome: Outcome) {
  let next = 0;
  const shown = new Set<string>();
  return async (name: string, args: Record<string, unknown>): Promise<ToolResult | { error: string; off?: boolean }> => {
    const tool = toolNamed(name);
    if (!tool) return { error: `No tool named ${name}.` };
    const off = toolOff(tool, ctx.features);
    if (off) return { error: off, off: true };
    const id = next++;
    outcome.ran.add(name);
    const label = tool.step(args);
    outcome.steps.push({ label });
    emit({ type: 'step', id, label });
    try {
      const result = await tool.run(ctx, args);
      outcome.briefs.set(name, result.brief);
      // While Gemini writes the answer, Tally's own sentence for this number goes in first, as is
      // (QA 2026-12-18: two devices got two different breakdowns of the same net worth).
      if (result.say && outcome.via === 'gemini' && !outcome.said.includes(result.say)) {
        outcome.said.push(result.say);
        // Unless Gemini already wrote it word for word (from another tool's facts): not again.
        if (!outcome.text.includes(result.say)) {
          const text = `${outcome.text && !outcome.text.endsWith('\n') ? '\n\n' : ''}${result.say}\n\n`;
          outcome.text += text;
          emit({ type: 'text', text });
        }
      }
      if (result.panel) {
        const key = `${result.panel.type}:${result.panel.href}`;
        if (!shown.has(key)) {
          shown.add(key);
          outcome.panels.push(result.panel);
          emit({ type: 'panel', panel: result.panel });
        }
      }
      if (result.cards?.length) {
        outcome.cards.push(...result.cards);
        outcome.cardIds.push(...result.cards.map((c) => c.requestId));
        emit({ type: 'cards', cards: result.cards });
      }
      return result;
    } catch (error) {
      console.error(`Agent tool ${name} failed`, error);
      return { error: error instanceof Error ? error.message : 'That lookup failed.' };
    } finally {
      emit({ type: 'stepDone', id });
    }
  };
}

/** Said before the built-in reader's guess, when the words matched nothing it knows. */
export const GUESSED = 'I couldn’t tell what you asked without Gemini, so here’s this month so far and what’s coming up. Ask about net worth, spending in a month, income, bills, investments, mortgages or a store’s charges.';

async function builtIn(question: string, today: string, run: ReturnType<typeof toolRunner>, emit: (e: AgentEvent) => void, outcome: Outcome, readOnly = false) {
  // What was already looked up (before Gemini failed) is said first; then the rest is looked up.
  // A sentence already in the answer (a tool's `say`) isn't said twice.
  const unsaid = (brief: string) => outcome.said.reduce((b, s) => b.replace(s, ''), brief).trim();
  const lines = [...outcome.briefs.values()].map(unsaid).filter(Boolean);
  const already = new Set(outcome.ran);
  const plan = builtInPlan(question, today, readOnly);
  if (plan.guessed && !lines.length && !outcome.said.length) lines.push(GUESSED);
  for (const { tool, ...args } of plan.calls as ToolCall[]) {
    if (already.has(tool)) continue;
    const result = await run(tool, args);
    lines.push('error' in result ? ('off' in result && result.off ? result.error : `I couldn’t read that just now (${result.error}).`) : result.brief);
  }
  const text = (outcome.text.trim() && !outcome.text.endsWith('\n') ? '\n\n' : '') + lines.join(' ');
  outcome.text += text;
  emit({ type: 'text', text });
}

async function withGemini(model: AgentModel, ctx: AgentCtx, system: string, history: Content[], question: string, run: ReturnType<typeof toolRunner>, emit: (e: AgentEvent) => void, outcome: Outcome) {
  // Look up what the question clearly asks for right away: the panel shows within a second, and
  // Gemini usually only has to write (picking tools itself took ~20 s on staging).
  const early = prefetchTools(question, ctx.today);
  const found = await Promise.all(early.map(async ({ tool, ...args }) => ({ tool, args, result: await run(tool, args) })));
  // Gemini never gets one of Tally's own sentences to copy back (QA 2026-12-18 F2), only the figures.
  const known = found.flatMap((f) => ('error' in f.result ? [] : [{ tool: f.tool, args: f.args, facts: withoutSaid(f.result.facts, outcome.said) }]));
  const asked = known.length
    ? `${question}\n\n(Tally already looked these up for this question; use them, and call a tool only for anything else you need:\n${JSON.stringify(known)})`
    : question;
  const contents: Content[] = [...history, { role: 'user', parts: [{ text: asked }] }];
  const show = (raw: string) => {
    // Where a sentence was left out, its line breaks don't add up to blank lines.
    const text = !outcome.text.trim() ? raw.trimStart() : outcome.text.endsWith('\n\n') ? raw.replace(/^\n+/, '') : outcome.text.endsWith('\n') ? raw.replace(/^\n+/, '\n') : raw;
    if (!text) return;
    outcome.text += text;
    emit({ type: 'text', text });
  };
  // Gemini's words a sentence at a time, without any that restate Tally's own sentences, so the
  // screen never shows a paragraph twice, not even while it streams (QA 2026-12-18 F2).
  const filter = repeatFilter(outcome.said);
  let wrote = '';
  const onText = (text: string) => {
    wrote += text;
    show(filter.push(text));
  };
  for (let round = 0; round <= MAX_ROUNDS; round++) {
    const parts = await model.turn({ system, contents, tools: geminiTools(ctx.features), final: round === MAX_ROUNDS, onText }).finally(() => show(filter.flush()));
    const calls = parts.filter((p): p is Part & { functionCall: NonNullable<Part['functionCall']> } => Boolean(p.functionCall)).slice(0, MAX_CALLS);
    if (!calls.length) return wrote;
    contents.push({ role: 'model', parts });
    const results = await Promise.all(calls.map((c) => run(c.functionCall.name, c.functionCall.args ?? {})));
    contents.push({
      role: 'user',
      parts: calls.map((c, i) => {
        const r = results[i]!;
        // A sentence already in the answer is never handed back as text, whichever tool said it first.
        return { functionResponse: { ...(c.functionCall.id && { id: c.functionCall.id }), name: c.functionCall.name, response: 'error' in r ? { error: r.error } : { facts: withoutSaid(r.facts, outcome.said) } } };
      }),
    });
    if (outcome.text && !outcome.text.endsWith('\n')) show('\n\n');
  }
  return wrote;
}

/** Earlier turns of the chat, as words only (no tool data), for follow-up questions. */
function historyOf(messages: Awaited<ReturnType<typeof chatMessages>>): Content[] {
  return messages
    .filter((m) => m.text.trim() && !m.failed)
    .slice(-HISTORY_TURNS)
    .map((m) => ({ role: m.role === 'user' ? 'user' : 'model', parts: [{ text: m.text }] }));
}

/**
 * The line under a short answer when Gemini didn't give the full one: one plain sentence,
 * not Gemini's error inside another sentence. Setup problems keep their fix, which the owner needs.
 */
export function fallbackNote(error: AiFailure): string {
  switch (error.kind) {
    case 'busy':
      return 'Gemini is busy right now, so this is the short version. Ask again in a few minutes for the full answer.';
    case 'slow':
      return 'Gemini took too long, so this is the short version. Ask again for the full answer.';
    case 'offline':
      return 'Tally couldn’t reach Gemini, so this is the short version. Ask again in a moment.';
    case 'limit':
      return 'Gemini’s free limit was reached, so this is the short version. Try again later.';
    default:
      return `This is the short version, because Gemini couldn’t answer. ${error.message}`;
  }
}

export type AnswerOptions = {
  /** This person's features: tools for a feature that's off aren't offered, nor pages. */
  features: ReadonlySet<FeatureKey>;
  /** Earlier turns, as words only. */
  history?: Content[];
  /** The daily Gemini limit is used up: the built-in reader answers, saying so. */
  overLimit?: string | null;
  emit?: (e: AgentEvent) => void;
  /** Known to be a question (Ask Tally sent it here): the built-in reader never hands it on as a change. */
  readOnly?: boolean;
};

/**
 * One answer, from Gemini (picking the read-only tools, or make_change for Ask Tally's cards) or the
 * built-in reader. Used by the Tally agent's chat and by Ask Tally (QA 2026-12-17: the two
 * assistants answer the same way). Throws only on a failure that isn't Gemini's.
 */
export async function answerQuestion(db: Db, userId: string, question: string, deps: AgentDeps, opts: AnswerOptions): Promise<Outcome> {
  const today = deps.today ?? todayIso();
  const emit = opts.emit ?? (() => {});
  const ctx: AgentCtx = { db, userId, today, quotes: deps.quotes, reader: deps.reader, features: opts.features };
  const outcome: Outcome = { text: '', panels: [], cards: [], cardIds: [], steps: [], via: 'built-in', ran: new Set(), briefs: new Map(), said: [] };
  const run = toolRunner(ctx, emit, outcome);
  if (deps.model && !opts.overLimit) {
    try {
      outcome.via = 'gemini';
      const wrote = await withGemini(deps.model, ctx, agentSystemPrompt(today, deps.name ?? null, opts.features), opts.history ?? [], question, run, emit, outcome);
      // Words Gemini wrote that only restated Tally's sentence still answered: Tally's sentence is the answer.
      if (!wrote.trim()) throw new AiFailure('Gemini didn’t write an answer.', 'busy');
    } catch (error) {
      if (!(error instanceof AiFailure)) throw error;
      // Gemini failed: answer with the built-in reader, reusing what was already looked up.
      console.error(`Agent fell back to the built-in reader: ${error.message}`);
      outcome.via = 'built-in';
      outcome.note = fallbackNote(error);
      await builtIn(question, today, run, emit, outcome, opts.readOnly);
    }
  } else {
    if (opts.overLimit) outcome.note = opts.overLimit;
    else if (!deps.model) outcome.note = 'Gemini isn’t set up, so this is the short version.';
    await builtIn(question, today, run, emit, outcome, opts.readOnly);
  }
  // Tally's own sentences once each, even if Gemini wrote one again (polish 2026-12-18 A4).
  outcome.text = withoutRepeats(outcome.text, outcome.said).trim();
  return outcome;
}

/**
 * Answers one question in a chat (a new chat when `chatId` is null or not this person's), sending
 * events as it goes and saving both the question and the answer.
 */
export async function runAgent(
  db: Db,
  userId: string,
  input: { chatId: number | null; text: string },
  emit: (e: AgentEvent) => void,
  deps: AgentDeps,
): Promise<void> {
  const features = await getFeatures(db, userId);
  if (!features.has('agent')) throw new Error('Tally agent is turned off. Turn it on in Settings → Features.');
  const question = input.text.trim().slice(0, MAX_QUESTION);
  if (!question) throw new Error('Ask a question, like “How are my investments doing?”');
  const now = deps.now ?? new Date();
  const chatId = (input.chatId !== null && (await ownChat(db, userId, input.chatId))) || (await startChat(db, userId));
  emit({ type: 'chat', chatId });
  const history = historyOf(await chatMessages(db, userId, chatId, HISTORY_TURNS));
  await addMessage(db, { chatId, userId, role: 'user', text: question });

  const overLimit = deps.model && (await geminiAnswersInLastDay(db, userId, now)) >= AGENT_DAILY_LIMIT ? `Tally agent has used Gemini ${AGENT_DAILY_LIMIT} times in the last day, so this is the short version.` : null;
  // Steps, panels and cards stream as they happen; kept here too in case the answer fails midway.
  const seen: { steps: Step[]; panels: Panel[]; cardIds: number[]; text: string } = { steps: [], panels: [], cardIds: [], text: '' };
  const tee = (e: AgentEvent) => {
    if (e.type === 'step') seen.steps.push({ label: e.label });
    if (e.type === 'panel') seen.panels.push(e.panel);
    if (e.type === 'cards') seen.cardIds.push(...e.cards.map((c) => c.requestId));
    if (e.type === 'text') seen.text += e.text;
    emit(e);
  };
  let outcome: Outcome;
  try {
    outcome = await answerQuestion(db, userId, question, deps, { features, history, overLimit, emit: tee });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Something went wrong.';
    await addMessage(db, { chatId, userId, role: 'agent', text: seen.text || message, steps: seen.steps, panels: seen.panels, cardIds: seen.cardIds, failed: true });
    emit({ type: 'error', message });
    return;
  }
  const messageId = await addMessage(db, { chatId, userId, role: 'agent', text: outcome.text, via: outcome.via, steps: outcome.steps, panels: outcome.panels, cardIds: outcome.cardIds });
  const cleaned = outcome.text !== seen.text.trim();
  emit({ type: 'done', via: outcome.via, messageId, ...(outcome.note && { note: outcome.note }), ...(cleaned && { text: outcome.text }) });
}
