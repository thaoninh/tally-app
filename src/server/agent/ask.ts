import type { Db } from '@/db';
import { routeOf } from '@/lib/agent/intent';
import type { Panel } from '@/lib/agent/panels';
import { todayIso } from '@/lib/format';
import { ASSISTANT_DAILY_LIMIT, cardsFor, isQuestion, MAX_TEXT, readRequest, recordQuestion, sentencesInLastDay, type Card } from '../assistant';
import { getFeatures } from '../mutations';
import { answerQuestion, type AgentDeps } from './index';

/** A question Ask Tally answered: the words and the same page pieces the Tally agent shows. */
export type AskAnswer = { text: string; panels: Panel[]; via: 'gemini' | 'built-in'; note?: string };
export type AskResult = { cards: Card[]; answer: AskAnswer | null };

/**
 * Ask Tally's one entry point (QA 2026-12-17: Ask Tally refused every question while the Tally agent
 * answered them). A change gets Ask Tally's cards to confirm, with Undo, exactly as before. A question
 * gets the Tally agent's answer: the same read-only tools, so every number comes from the page's own
 * function, and the same panels with their "Open …" links. Nothing is saved to the agent's chats.
 *
 * Which is which: the built-in reader's words first (`routeOf`: "add …", "categorize …", "spent $35 …"
 * are changes; "what …", "how much …", "…?" are questions). When it can't tell, Gemini decides inside
 * the agent's answer (it calls make_change for a change); without Gemini, a sentence the built-in
 * change reader can make a card from is a change and anything else is answered. A sentence read as a
 * change that Gemini says is a question is answered too.
 *
 * Works with either Ask Tally or the Tally agent on, like Ask Tally's cards always have.
 */
export async function askAnything(db: Db, userId: string, text: string, deps: AgentDeps): Promise<AskResult> {
  const features = await getFeatures(db, userId);
  if (!features.has('assistant') && !features.has('agent')) throw new Error('Ask Tally is turned off. Turn it on in Settings → Features.');
  const sentence = text.trim().slice(0, MAX_TEXT);
  if (!sentence) throw new Error('Type a question or what to change, for example “What’s my net worth?” or “income of $400 on Nov 20”.');
  const today = deps.today ?? todayIso();
  const now = deps.now ?? new Date();
  const route = routeOf(sentence);

  let askedGemini = false;
  let readOnly = route === 'question';
  if (route === 'change' || (route === 'unsure' && !deps.model)) {
    const read = await readRequest(db, userId, sentence, deps.reader, today, now);
    askedGemini = read.via === 'gemini';
    const madeCard = read.drafts.some((d) => d.tool !== 'reply');
    if (!isQuestion(read.drafts) && (route === 'change' || madeCard)) {
      return { cards: await cardsFor(db, userId, sentence, read.drafts, read.via, today), answer: null };
    }
    // Gemini says it's a question, or the built-in reader couldn't make a card from it: answer it.
    readOnly = true;
  }

  const overLimit =
    deps.model && (await sentencesInLastDay(db, userId, now)) >= ASSISTANT_DAILY_LIMIT
      ? `Ask Tally has used Gemini ${ASSISTANT_DAILY_LIMIT} times in the last day, so this is the short version.`
      : null;
  const outcome = await answerQuestion(db, userId, sentence, deps, { features, overLimit, readOnly });
  // Ask Tally's cards were saved (and counted) already; a plain answer is kept here so it counts too.
  if (!outcome.cards.length) await recordQuestion(db, userId, sentence, askedGemini || outcome.via === 'gemini' ? 'gemini' : 'built-in', outcome.text);
  return {
    cards: outcome.cards,
    answer: { text: outcome.text, panels: outcome.panels, via: outcome.via, ...(outcome.note && { note: outcome.note }) },
  };
}
