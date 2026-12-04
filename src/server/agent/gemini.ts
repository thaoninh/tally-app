import { AiFailure, failFrom, geminiConfigured, MAX_OUTPUT_TOKENS, quickModel, quickThinking, setting, unreachable } from '../ai';

/**
 * The Tally agent's line to Gemini (bug #35): function calling, streamed, so the answer's words show
 * as they are written. Tests use a fake with the same shape.
 */

export type Part = {
  text?: string;
  thought?: boolean;
  thoughtSignature?: string;
  /** Newer models give each call an id, which its response must repeat. */
  functionCall?: { id?: string; name: string; args?: Record<string, unknown> };
  functionResponse?: { id?: string; name: string; response: unknown };
};
export type Content = { role: 'user' | 'model'; parts: Part[] };

export type Turn = {
  system: string;
  contents: Content[];
  tools: unknown;
  /** No more tool calls: Gemini must answer in words now. */
  final?: boolean;
  /** Each piece of the answer's text as it arrives. */
  onText(text: string): void;
};

export interface AgentModel {
  readonly model: string;
  /** One reply from Gemini: its parts (text and tool calls), in order. */
  turn(turn: Turn): Promise<Part[]>;
}

/** One round can't take longer than this; the chat waits for it. */
export const AGENT_TURN_TIMEOUT_MS = 60_000;

type Chunk = { candidates?: { finishReason?: string; content?: { parts?: Part[] } }[] };

/** Reads Gemini's server-sent events: one JSON chunk per `data:` line. */
export async function readSse(body: ReadableStream<Uint8Array>, onChunk: (chunk: Chunk) => void) {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  const line = (l: string) => {
    if (!l.startsWith('data:')) return;
    const data = l.slice(5).trim();
    if (!data || data === '[DONE]') return;
    try {
      onChunk(JSON.parse(data) as Chunk);
    } catch {
      // A broken line: skip it.
    }
  };
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let at = buffer.indexOf('\n');
    while (at >= 0) {
      line(buffer.slice(0, at).replace(/\r$/, ''));
      buffer = buffer.slice(at + 1);
      at = buffer.indexOf('\n');
    }
  }
  line(buffer);
}

/** Joins the streamed pieces: neighbouring plain text becomes one part; calls and signatures stay as sent. */
export function collectParts(chunks: Part[]): Part[] {
  const out: Part[] = [];
  for (const p of chunks) {
    const last = out.at(-1);
    const plain = (x: Part) => x.text !== undefined && !x.thought && !x.functionCall && !x.thoughtSignature;
    if (last && plain(last) && plain(p)) last.text += p.text!;
    else out.push({ ...p });
  }
  return out;
}

export function realAgentGemini(): AgentModel {
  const model = quickModel();
  return {
    model,
    async turn({ system, contents, tools, final, onText }) {
      if (!geminiConfigured()) throw new AiFailure('Gemini is not set up.');
      const started = Date.now();
      const post = async (thinking: Record<string, string | number> | undefined) => {
        try {
          return await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:streamGenerateContent?alt=sse`, {
            method: 'POST',
            headers: { 'content-type': 'application/json', 'x-goog-api-key': setting('GEMINI_API_KEY') },
            body: JSON.stringify({
              systemInstruction: { parts: [{ text: system }] },
              contents,
              tools,
              toolConfig: { functionCallingConfig: { mode: final ? 'NONE' : 'AUTO' } },
              generationConfig: { temperature: 0.3, maxOutputTokens: MAX_OUTPUT_TOKENS, ...(thinking && { thinkingConfig: thinking }) },
            }),
            signal: AbortSignal.timeout(AGENT_TURN_TIMEOUT_MS),
          });
        } catch (error) {
          throw unreachable(error, model);
        }
      };
      const thinking = quickThinking(model);
      let response = await post(thinking);
      if (response.status === 400 && thinking?.thinkingLevel === 'minimal' && /thinking/i.test(await response.clone().text())) {
        response = await post({ thinkingLevel: 'low' });
      }
      if (!response.ok) await failFrom(response, model);
      if (!response.body) throw new AiFailure('Gemini sent an empty answer. Try again.');
      const parts: Part[] = [];
      let finish: string | undefined;
      try {
        await readSse(response.body, (chunk) => {
          const c = chunk.candidates?.[0];
          if (c?.finishReason) finish = c.finishReason;
          for (const p of c?.content?.parts ?? []) {
            parts.push(p);
            if (p.text && !p.thought) onText(p.text);
          }
        });
      } catch (error) {
        throw unreachable(error, model);
      }
      console.log(`Agent turn answered in ${Date.now() - started} ms (model ${model})`);
      if (finish === 'MAX_TOKENS') throw new AiFailure('Gemini’s answer was cut off before it finished. Try again.');
      return collectParts(parts);
    },
  };
}
