import type { Card } from '@/server/assistant';
import type { Panel } from './panels';

/**
 * What the agent sends while it answers (bug #35), one JSON object per line. The chat shows each as
 * it arrives: steps under the face, the answer text as it's written, then the page pieces.
 */
export type AgentEvent =
  /** The chat this answer belongs to (a new one when the question started it). */
  | { type: 'chat'; chatId: number }
  | { type: 'step'; id: number; label: string }
  | { type: 'stepDone'; id: number }
  /** More of the answer's text. */
  | { type: 'text'; text: string }
  | { type: 'panel'; panel: Panel }
  /** Ask Tally cards to confirm a change. */
  | { type: 'cards'; cards: Card[] }
  /** `text`: the answer as saved, sent only when it differs from what streamed (a repeated sentence taken out), so the chat shows the same text as after a reload. */
  | { type: 'done'; via: 'gemini' | 'built-in'; messageId: number; note?: string; text?: string }
  | { type: 'error'; message: string };

export const encodeEvent = (event: AgentEvent): string => `${JSON.stringify(event)}\n`;

/**
 * Splits a stream of text into events. Feed it chunks as they come; it keeps a partial line until
 * the rest arrives. Lines that aren't JSON are skipped.
 */
export function eventReader(onEvent: (event: AgentEvent) => void) {
  let buffer = '';
  const flushLine = (line: string) => {
    if (!line.trim()) return;
    try {
      onEvent(JSON.parse(line) as AgentEvent);
    } catch {
      // Not one of ours: ignore.
    }
  };
  return {
    push(chunk: string) {
      buffer += chunk;
      let at = buffer.indexOf('\n');
      while (at >= 0) {
        flushLine(buffer.slice(0, at));
        buffer = buffer.slice(at + 1);
        at = buffer.indexOf('\n');
      }
    },
    end() {
      flushLine(buffer);
      buffer = '';
    },
  };
}
