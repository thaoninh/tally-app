import { and, asc, count, desc, eq, gt, inArray } from 'drizzle-orm';
import type { Db } from '@/db';
import { agentChats, agentMessages, assistantRequests } from '@/db/schema';
import type { Panel } from '@/lib/agent/panels';

/** Tally agent chats, kept per person (bug #35). */

export type Step = { label: string };

/** A message as the chat shows it. */
export type ChatMessage = {
  id: number;
  role: 'user' | 'agent';
  text: string;
  steps: Step[];
  panels: Panel[];
  /** What happened to each Ask Tally card this answer offered. */
  cards: { requestId: number; status: string; result: string | null }[];
  failed: boolean;
};

/** Answers written by Gemini per person per 24 hours. Past it, the built-in reader answers. */
export const AGENT_DAILY_LIMIT = 100;

/** Messages loaded when the chat opens, and turns of it sent back to Gemini for follow-ups. */
export const SHOWN_MESSAGES = 60;
export const HISTORY_TURNS = 8;

export async function startChat(db: Db, userId: string): Promise<number> {
  const [row] = await db.insert(agentChats).values({ userId }).returning({ id: agentChats.id });
  return row!.id;
}

/** The chat if it's this person's, else null. */
export async function ownChat(db: Db, userId: string, chatId: number): Promise<number | null> {
  const [row] = await db
    .select({ id: agentChats.id })
    .from(agentChats)
    .where(and(eq(agentChats.id, chatId), eq(agentChats.userId, userId)));
  return row?.id ?? null;
}

export async function latestChatId(db: Db, userId: string): Promise<number | null> {
  const [row] = await db.select({ id: agentChats.id }).from(agentChats).where(eq(agentChats.userId, userId)).orderBy(desc(agentChats.updatedAt), desc(agentChats.id)).limit(1);
  return row?.id ?? null;
}

export async function addMessage(
  db: Db,
  m: { chatId: number; userId: string; role: 'user' | 'agent'; text: string; via?: 'gemini' | 'built-in'; steps?: Step[]; panels?: Panel[]; cardIds?: number[]; failed?: boolean },
): Promise<number> {
  const [row] = await db
    .insert(agentMessages)
    .values({
      chatId: m.chatId,
      userId: m.userId,
      role: m.role,
      text: m.text,
      via: m.via ?? null,
      steps: m.steps ?? null,
      panels: m.panels ?? null,
      cardIds: m.cardIds ?? null,
      failed: m.failed ?? false,
    })
    .returning({ id: agentMessages.id });
  await db.update(agentChats).set({ updatedAt: new Date() }).where(eq(agentChats.id, m.chatId));
  return row!.id;
}

/** The last messages of a chat, oldest first, with what became of their cards. */
export async function chatMessages(db: Db, userId: string, chatId: number, limit = SHOWN_MESSAGES): Promise<ChatMessage[]> {
  const rows = (
    await db
      .select()
      .from(agentMessages)
      .where(and(eq(agentMessages.chatId, chatId), eq(agentMessages.userId, userId)))
      .orderBy(desc(agentMessages.id))
      .limit(limit)
  ).reverse();
  const ids = rows.flatMap((r) => (Array.isArray(r.cardIds) ? (r.cardIds as number[]) : []));
  const cards = ids.length
    ? await db
        .select({ id: assistantRequests.id, status: assistantRequests.status, result: assistantRequests.result })
        .from(assistantRequests)
        .where(and(inArray(assistantRequests.id, ids), eq(assistantRequests.userId, userId)))
        .orderBy(asc(assistantRequests.id))
    : [];
  const byId = new Map(cards.map((c) => [c.id, c]));
  return rows.map((r) => ({
    id: r.id,
    role: r.role,
    text: r.text,
    steps: (r.steps as Step[] | null) ?? [],
    panels: (r.panels as Panel[] | null) ?? [],
    cards: ((r.cardIds as number[] | null) ?? []).flatMap((id) => {
      const c = byId.get(id);
      return c ? [{ requestId: id, status: c.status, result: c.result }] : [];
    }),
    failed: r.failed,
  }));
}

/** Gemini answers this person got in the last 24 hours. */
export async function geminiAnswersInLastDay(db: Db, userId: string, now = new Date()): Promise<number> {
  const since = new Date(now.getTime() - 24 * 60 * 60 * 1000);
  const [row] = await db
    .select({ n: count() })
    .from(agentMessages)
    .where(and(eq(agentMessages.userId, userId), eq(agentMessages.role, 'agent'), eq(agentMessages.via, 'gemini'), gt(agentMessages.createdAt, since)));
  return row?.n ?? 0;
}
