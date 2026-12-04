import type { Db } from '@/db';
import type { AgentEvent } from '@/lib/agent/events';
import { builtInTools, prefetchTools, type ToolCall } from '@/lib/agent/intent';
import type { Panel } from '@/lib/agent/panels';
import { longDate, todayIso } from '@/lib/format';
import type { Reader } from '../assistant';
import { AiFailure } from '../ai';
import { getFeatures } from '../mutations';
import type { QuoteSource } from '../quotes';
import { addMessage, AGENT_DAILY_LIMIT, chatMessages, geminiAnswersInLastDay, HISTORY_TURNS, ownChat, startChat, type Step } from './chats';
import type { AgentModel, Content, Part } from './gemini';
import { geminiTools, toolNamed, type AgentCtx, type ToolResult } from './tools';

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

export function agentSystemPrompt(today: string, name: string | null) {
  return [
    `You are Tally, the money assistant inside Tally, a household finance app${name ? `, talking with ${name}` : ''}. Today is ${longDate(today)} (${today}).`,
    'Answer questions about this household’s own money. Never guess a number: call the tools, several at once when the question needs them, and use their numbers exactly as written.',
    'The screen already shows a panel for every tool you call, so do not list every number. Lead with the answer in 2 to 5 short sentences (or a short list): what stands out, how it compares, and one practical idea when it helps.',
    'For anything that adds or changes data, call make_change with the person’s own words, then tell them to check the card and tap Confirm. Never say a change was made.',
    'You are not a licensed financial advisor. On investments you may point out things like concentration, cash share or how they compare with the S&P 500, but do not tell them to buy or sell a particular security.',
    'Percentages in the facts carry their sign (+8.2%, -24.0%): write “down 24.0%” or “-24.0%”, never “down -24.0%”.',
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

type Outcome = { text: string; panels: Panel[]; cardIds: number[]; steps: Step[]; via: 'gemini' | 'built-in'; note?: string; ran: Set<string>; briefs: Map<string, string> };

/** Runs tools, telling the chat each step, and gathers what they showed. */
function toolRunner(ctx: AgentCtx, emit: (e: AgentEvent) => void, outcome: Outcome) {
  let next = 0;
  const shown = new Set<string>();
  return async (name: string, args: Record<string, unknown>): Promise<ToolResult | { error: string }> => {
    const tool = toolNamed(name);
    if (!tool) return { error: `No tool named ${name}.` };
    const id = next++;
    outcome.ran.add(name);
    const label = tool.step(args);
    outcome.steps.push({ label });
    emit({ type: 'step', id, label });
    try {
      const result = await tool.run(ctx, args);
      outcome.briefs.set(name, result.brief);
      if (result.panel) {
        const key = `${result.panel.type}:${result.panel.href}`;
        if (!shown.has(key)) {
          shown.add(key);
          outcome.panels.push(result.panel);
          emit({ type: 'panel', panel: result.panel });
        }
      }
      if (result.cards?.length) {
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

async function builtIn(question: string, today: string, run: ReturnType<typeof toolRunner>, emit: (e: AgentEvent) => void, outcome: Outcome) {
  // What was already looked up (before Gemini failed) is said first; then the rest is looked up.
  const lines = [...outcome.briefs.values()];
  const already = new Set(outcome.ran);
  for (const { tool, ...args } of builtInTools(question, today) as ToolCall[]) {
    if (already.has(tool)) continue;
    const result = await run(tool, args);
    lines.push('error' in result ? `I couldn’t read that just now (${result.error}).` : result.brief);
  }
  const text = (outcome.text ? '\n\n' : '') + lines.join(' ');
  outcome.text += text;
  emit({ type: 'text', text });
}

async function withGemini(model: AgentModel, ctx: AgentCtx, system: string, history: Content[], question: string, run: ReturnType<typeof toolRunner>, emit: (e: AgentEvent) => void, outcome: Outcome) {
  // Look up what the question clearly asks for right away: the panel shows within a second, and
  // Gemini usually only has to write (picking tools itself took ~20 s on staging).
  const early = prefetchTools(question, ctx.today);
  const found = await Promise.all(early.map(async ({ tool, ...args }) => ({ tool, args, result: await run(tool, args) })));
  const known = found.flatMap((f) => ('error' in f.result ? [] : [{ tool: f.tool, args: f.args, facts: f.result.facts }]));
  const asked = known.length
    ? `${question}\n\n(Tally already looked these up for this question; use them, and call a tool only for anything else you need:\n${JSON.stringify(known)})`
    : question;
  const contents: Content[] = [...history, { role: 'user', parts: [{ text: asked }] }];
  const onText = (text: string) => {
    outcome.text += text;
    emit({ type: 'text', text });
  };
  for (let round = 0; round <= MAX_ROUNDS; round++) {
    const parts = await model.turn({ system, contents, tools: geminiTools(), final: round === MAX_ROUNDS, onText });
    const calls = parts.filter((p): p is Part & { functionCall: NonNullable<Part['functionCall']> } => Boolean(p.functionCall)).slice(0, MAX_CALLS);
    if (!calls.length) return;
    contents.push({ role: 'model', parts });
    const results = await Promise.all(calls.map((c) => run(c.functionCall.name, c.functionCall.args ?? {})));
    contents.push({
      role: 'user',
      parts: calls.map((c, i) => {
        const r = results[i]!;
        return { functionResponse: { ...(c.functionCall.id && { id: c.functionCall.id }), name: c.functionCall.name, response: 'error' in r ? { error: r.error } : { facts: r.facts } } };
      }),
    });
    if (outcome.text && !outcome.text.endsWith('\n')) onText('\n\n');
  }
}

/** Earlier turns of the chat, as words only (no tool data), for follow-up questions. */
function historyOf(messages: Awaited<ReturnType<typeof chatMessages>>): Content[] {
  return messages
    .filter((m) => m.text.trim() && !m.failed)
    .slice(-HISTORY_TURNS)
    .map((m) => ({ role: m.role === 'user' ? 'user' : 'model', parts: [{ text: m.text }] }));
}

/**
 * Answers one question in a chat (a new chat when `chatId` is null or not this person's), sending
 * events as it goes and saving both the question and the answer.
 */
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

export async function runAgent(
  db: Db,
  userId: string,
  input: { chatId: number | null; text: string },
  emit: (e: AgentEvent) => void,
  deps: AgentDeps,
): Promise<void> {
  if (!(await getFeatures(db, userId)).has('agent')) throw new Error('Tally agent is turned off. Turn it on in Settings → Features.');
  const question = input.text.trim().slice(0, MAX_QUESTION);
  if (!question) throw new Error('Ask a question, like “How are my investments doing?”');
  const today = deps.today ?? todayIso();
  const now = deps.now ?? new Date();
  const chatId = (input.chatId !== null && (await ownChat(db, userId, input.chatId))) || (await startChat(db, userId));
  emit({ type: 'chat', chatId });
  const history = historyOf(await chatMessages(db, userId, chatId, HISTORY_TURNS));
  await addMessage(db, { chatId, userId, role: 'user', text: question });

  const ctx: AgentCtx = { db, userId, today, quotes: deps.quotes, reader: deps.reader };
  const outcome: Outcome = { text: '', panels: [], cardIds: [], steps: [], via: 'built-in', ran: new Set(), briefs: new Map() };
  const run = toolRunner(ctx, emit, outcome);
  let failed = false;
  const overLimit = deps.model ? (await geminiAnswersInLastDay(db, userId, now)) >= AGENT_DAILY_LIMIT : false;
  try {
    if (deps.model && !overLimit) {
      try {
        outcome.via = 'gemini';
        await withGemini(deps.model, ctx, agentSystemPrompt(today, deps.name ?? null), history, question, run, emit, outcome);
        if (!outcome.text.trim()) throw new AiFailure('Gemini didn’t write an answer.', 'busy');
      } catch (error) {
        if (!(error instanceof AiFailure)) throw error;
        // Gemini failed: answer with the built-in reader, reusing what was already looked up.
        console.error(`Agent fell back to the built-in reader: ${error.message}`);
        outcome.via = 'built-in';
        outcome.note = fallbackNote(error);
        await builtIn(question, today, run, emit, outcome);
      }
    } else {
      if (overLimit) outcome.note = `Tally agent has used Gemini ${AGENT_DAILY_LIMIT} times in the last day, so this is the short version.`;
      else if (!deps.model) outcome.note = 'Gemini isn’t set up, so this is the short version.';
      await builtIn(question, today, run, emit, outcome);
    }
  } catch (error) {
    failed = true;
    outcome.text = outcome.text || (error instanceof Error ? error.message : 'Something went wrong.');
    await addMessage(db, { chatId, userId, role: 'agent', text: outcome.text, steps: outcome.steps, panels: outcome.panels, cardIds: outcome.cardIds, failed });
    emit({ type: 'error', message: error instanceof Error ? error.message : 'Something went wrong.' });
    return;
  }
  const text = outcome.text.trim();
  const messageId = await addMessage(db, { chatId, userId, role: 'agent', text, via: outcome.via, steps: outcome.steps, panels: outcome.panels, cardIds: outcome.cardIds });
  emit({ type: 'done', via: outcome.via, messageId, ...(outcome.note && { note: outcome.note }) });
}
