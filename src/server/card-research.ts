import type { ResearchSource } from '@/lib/card-research';
import { readGeminiAnswer, type GeminiReply } from '@/lib/gemini-answer';
import { geminiSaid, searchRefused } from '@/lib/gemini-error';
import { AiFailure, failFrom, GEMINI_TIMEOUT_MS, geminiConfigured, lookupModel, MAX_OUTPUT_TOKENS, setting, unreachable } from './ai';

export type ResearchAnswer = {
  text: string;
  sources: ResearchSource[];
  /** False when Gemini answered from what it already knows because its web search was refused. */
  searched: boolean;
};

/** Looks a card up on the web. Tests use a fake with the same shape. */
export interface CardResearchPort {
  readonly model: string;
  /**
   * `allowUnsearched`: when the search is refused, answer without it (a new card, where Gemini's own
   * knowledge still beats an empty form). Otherwise a refusal throws `SearchRefused`.
   */
  research(prompt: string, options?: { allowUnsearched?: boolean }): Promise<ResearchAnswer>;
}

/** Gemini wouldn't search the web for this key and model. */
export class SearchRefused extends AiFailure {
  constructor(model: string) {
    super(
      `Gemini wouldn’t search the web with this key (model ${model}), so Tally can’t check the card’s current benefits. A free Gemini key may not include Google Search for every model: try again tomorrow, set GEMINI_LOOKUP_MODEL to a model whose free plan includes search, or turn on billing for the key in Google AI Studio. You can still edit the card’s benefits by hand.`,
      'limit',
    );
    this.name = 'SearchRefused';
  }
}

type GroundedReply = GeminiReply & {
  candidates?: { groundingMetadata?: { groundingChunks?: { web?: { uri?: string; title?: string } }[] } }[];
};

/** The web pages Gemini's search used, once each. */
export function groundingSources(reply: GroundedReply): ResearchSource[] {
  const seen = new Set<string>();
  const out: ResearchSource[] = [];
  for (const chunk of reply.candidates?.[0]?.groundingMetadata?.groundingChunks ?? []) {
    const url = chunk.web?.uri;
    if (!url || seen.has(url)) continue;
    seen.add(url);
    out.push({ url, title: chunk.web?.title || new URL(url).hostname });
  }
  return out.slice(0, 15);
}

/** What a lookup asks when Gemini can't search: the same answer, from what it knows, unsure parts in notes. */
export const unsearchedPrompt = (prompt: string) =>
  `${prompt}\n\nYou can't search the web for this one: answer from what you already know. Put anything you aren't sure is still current in "notes", and leave "officialPages" with only the card's official page if you know it.`;

/**
 * Gemini with Google Search grounding, through the same key as Tally's other AI (`lookupModel`). Runs
 * in the background (it searches several pages), so it gets the long timeout.
 */
export function realCardResearch(): CardResearchPort {
  const model = lookupModel();
  const call = async (prompt: string, search: boolean): Promise<Response> => {
    try {
      return await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-goog-api-key': setting('GEMINI_API_KEY') },
        body: JSON.stringify({
          contents: [{ parts: [{ text: prompt }] }],
          ...(search ? { tools: [{ google_search: {} }] } : {}),
          generationConfig: { temperature: 0, maxOutputTokens: MAX_OUTPUT_TOKENS },
        }),
        signal: AbortSignal.timeout(GEMINI_TIMEOUT_MS),
      });
    } catch (error) {
      throw unreachable(error, model);
    }
  };
  return {
    model,
    async research(prompt, options = {}) {
      let response = await call(prompt, true);
      let searched = true;
      if (!response.ok) {
        const body = await response.text().catch(() => '');
        if (!searchRefused(response.status, body)) await failFrom(new Response(body, { status: response.status }), model);
        // Gemini's words name the quota or the reason; the key never appears in them.
        console.error(`Gemini search refused ${response.status} (model ${model}): ${geminiSaid(body)}`);
        if (!options.allowUnsearched) throw new SearchRefused(model);
        response = await call(unsearchedPrompt(prompt), false);
        searched = false;
        if (!response.ok) await failFrom(response, model);
      }
      const reply = (await response.json()) as GroundedReply;
      const { text, cutOff } = readGeminiAnswer(reply);
      if (cutOff) throw new AiFailure('Gemini’s answer was cut off before it finished. Try again.');
      if (!text) throw new AiFailure('Gemini did not find the card. Check its name and try again.');
      return { text, sources: searched ? groundingSources(reply) : [], searched };
    },
  };
}

export function getCardResearch(): CardResearchPort {
  if (!geminiConfigured()) throw new AiFailure('Looking cards up needs Gemini. Add GEMINI_API_KEY, or edit the card’s benefits by hand.');
  return realCardResearch();
}
