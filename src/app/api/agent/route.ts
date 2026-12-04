import { z } from 'zod';
import { getDb } from '@/db';
import { encodeEvent, type AgentEvent } from '@/lib/agent/events';
import { geminiConfigured, geminiJson } from '@/server/ai';
import { runAgent, MAX_QUESTION } from '@/server/agent';
import { realAgentGemini } from '@/server/agent/gemini';
import { onceEach } from '@/server/agent/tools';
import { currentUser } from '@/server/auth';
import { defaultQuotes } from '@/server/quotes';

// A few Gemini rounds plus the lookups; most answers take 3 to 15 seconds.
export const maxDuration = 300;

const body = z.object({ chatId: z.number().int().positive().nullable(), text: z.string().min(1).max(MAX_QUESTION) });

/** Tally agent (bug #35): answers one question, streaming events as lines of JSON (src/lib/agent/events.ts). */
export async function POST(request: Request) {
  const user = await currentUser();
  if (!user) return new Response('Sign in first.', { status: 401 });
  const parsed = body.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return new Response('Ask a question of up to 500 characters.', { status: 400 });
  const db = await getDb();
  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const emit = (event: AgentEvent) => {
        try {
          controller.enqueue(encoder.encode(encodeEvent(event)));
        } catch {
          // The page went away; keep going so the answer is still saved.
        }
      };
      try {
        await runAgent(db, user.id, parsed.data, emit, {
          model: geminiConfigured() ? realAgentGemini() : null,
          quotes: onceEach(defaultQuotes()),
          reader: geminiConfigured() ? geminiJson : null,
          name: user.name?.split(' ')[0] ?? null,
        });
      } catch (error) {
        console.error('Tally agent failed', error);
        emit({ type: 'error', message: error instanceof Error ? error.message : 'Something went wrong.' });
      } finally {
        try {
          controller.close();
        } catch {
          // Already closed.
        }
      }
    },
  });
  return new Response(stream, { headers: { 'content-type': 'application/x-ndjson; charset=utf-8', 'cache-control': 'no-store', 'x-accel-buffering': 'no' } });
}
