import { readGeminiAnswer, type GeminiReply } from '@/lib/gemini-answer';
import { describeGeminiError } from '@/lib/gemini-error';

/** The one AI call the app makes. Tests use a fake with the same shape. */
export interface AiPort {
  readonly model: string;
  suggest(prompt: string): Promise<string>;
}

/**
 * Why Gemini didn't answer, for callers that word it themselves (the Tally agent's note):
 * busy (overloaded or a server error), slow (timed out), offline (no connection), limit (429),
 * or setup (the key, model or project needs fixing; the message says how).
 */
export type AiFailureKind = 'busy' | 'slow' | 'offline' | 'limit' | 'setup' | 'other';

export class AiFailure extends Error {
  readonly kind: AiFailureKind;
  constructor(message: string, kind: AiFailureKind = 'other') {
    super(message);
    this.name = 'AiFailure';
    this.kind = kind;
  }
}

/** Sorts a Gemini HTTP status into an AiFailureKind. */
export function failureKind(status: number): AiFailureKind {
  if (status === 429) return 'limit';
  if (status >= 500) return 'busy';
  if (status === 400 || status === 401 || status === 403 || status === 404) return 'setup';
  return 'other';
}

/** Reads a setting without stray spaces or line breaks, which pasting into a dashboard can add. */
export const setting = (name: string): string => (process.env[name] ?? '').replace(/\s+/g, '');

export const geminiConfigured = (): boolean => Boolean(setting('GEMINI_API_KEY'));

// gemini-2.5-flash now answers 404 for new keys (2026-11).
const DEFAULT_MODEL = 'gemini-3.5-flash';

/**
 * How long to wait for Gemini. Answers are written in the background (bug #21: Gemini can take
 * minutes), so this only has to stay under Vercel's 300 s function limit.
 */
export const GEMINI_TIMEOUT_MS = 240_000;

/**
 * Room for Gemini's reply. Its thinking counts toward this too, so it must be far more than the
 * answer itself: at 2,048 a long think left the briefing ending mid-sentence (bug #26).
 */
export const MAX_OUTPUT_TOKENS = 32_768;

/** A request that never got an answer: too slow (the timeout fired) or no connection. */
export function unreachable(error: unknown, model: string): AiFailure {
  const slow = error instanceof Error && (error.name === 'TimeoutError' || error.name === 'AbortError');
  console.error(`Gemini ${slow ? 'timed out' : 'unreachable'} (model ${model})`);
  return slow
    ? new AiFailure('Gemini took too long to answer. Try again in a moment.', 'slow')
    : new AiFailure('Could not reach Gemini. Try again in a moment.', 'offline');
}

/**
 * Throws an AiFailure that says what Gemini actually objected to (bug #21: every 400 used to read as
 * "key not accepted"). Gemini's reason goes to the server log so it shows in Vercel; the key never does.
 */
export async function failFrom(response: Response, model: string): Promise<never> {
  const body = await response.text().catch(() => '');
  const { reason, message } = describeGeminiError(response.status, body, model);
  console.error(`Gemini ${response.status} ${reason} (model ${model})`);
  throw new AiFailure(message, failureKind(response.status));
}

/** Google's Gemini through its public REST API. The key never leaves the server or reaches a log. */
export function realGemini(): AiPort {
  const model = setting('GEMINI_MODEL') || DEFAULT_MODEL;
  return {
    model,
    async suggest(prompt) {
      let response: Response;
      try {
        response = await fetch(
          `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`,
          {
            method: 'POST',
            headers: { 'content-type': 'application/json', 'x-goog-api-key': setting('GEMINI_API_KEY') },
            body: JSON.stringify({
              contents: [{ parts: [{ text: prompt }] }],
              generationConfig: { temperature: 0.4, maxOutputTokens: MAX_OUTPUT_TOKENS },
            }),
            signal: AbortSignal.timeout(GEMINI_TIMEOUT_MS),
          },
        );
      } catch (error) {
        throw unreachable(error, model);
      }
      if (!response.ok) await failFrom(response, model);
      const { text, cutOff } = readGeminiAnswer((await response.json()) as GeminiReply);
      // Never save half an answer (bug #26): ask again instead.
      if (cutOff) {
        console.error(`Gemini MAX_TOKENS (model ${model})`);
        throw new AiFailure('Gemini’s answer was cut off before it finished. Try again.');
      }
      if (!text) throw new AiFailure('Gemini did not return any suggestions. Try again.');
      return text;
    },
  };
}

let instance: AiPort | null = null;

export function getAi(): AiPort {
  if (!geminiConfigured()) {
    throw new AiFailure('Suggestions from Gemini are not set up. Add GEMINI_API_KEY, or copy the prompt into any AI app.');
  }
  instance ??= realGemini();
  return instance;
}

/** What Gemini read from a receipt photo, before it is checked. Amounts in dollars, as Gemini writes them. */
export type GeminiReceipt = {
  merchant: string | null;
  date: string | null;
  items: { description: string; amount: number; categoryId: number | null }[];
  tax: number | null;
  total: number | null;
};

/**
 * Reads a receipt photo with Gemini (only when GEMINI_API_KEY is set) and files each line under
 * one of `categories`. The photo is sent once and not kept by Tally.
 */
export async function readReceiptWithGemini(
  image: Uint8Array,
  mimeType: string,
  categories: { id: number; label: string }[],
): Promise<GeminiReceipt> {
  if (!geminiConfigured()) throw new AiFailure('Gemini is not set up.');
  const model = setting('GEMINI_MODEL') || DEFAULT_MODEL;
  const prompt = [
    'This is a photo of a store or restaurant receipt. Read every purchased line item with its price as printed (after any per-item discount).',
    'Discounts or coupons listed as separate lines are items with a negative amount. Do not include subtotal, tax, total, payment or change lines as items.',
    'For each item, choose the best category id from this list, or null if none fits:',
    ...categories.map((c) => `${c.id}: ${c.label}`),
    'Give the date as YYYY-MM-DD if printed. Amounts are numbers in dollars.',
  ].join('\n');
  const schema = {
    type: 'OBJECT',
    properties: {
      merchant: { type: 'STRING', nullable: true },
      date: { type: 'STRING', nullable: true },
      items: {
        type: 'ARRAY',
        items: {
          type: 'OBJECT',
          properties: {
            description: { type: 'STRING' },
            amount: { type: 'NUMBER' },
            categoryId: { type: 'INTEGER', nullable: true },
          },
          required: ['description', 'amount'],
        },
      },
      tax: { type: 'NUMBER', nullable: true },
      total: { type: 'NUMBER', nullable: true },
    },
    required: ['items'],
  };
  let response: Response;
  try {
    response = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-goog-api-key': setting('GEMINI_API_KEY') },
      body: JSON.stringify({
        contents: [{ parts: [{ inline_data: { mime_type: mimeType, data: Buffer.from(image).toString('base64') } }, { text: prompt }] }],
        generationConfig: {
          temperature: 0,
          maxOutputTokens: MAX_OUTPUT_TOKENS,
          responseMimeType: 'application/json',
          responseSchema: schema,
        },
      }),
      signal: AbortSignal.timeout(GEMINI_TIMEOUT_MS),
    });
  } catch (error) {
    throw unreachable(error, model);
  }
  if (!response.ok) await failFrom(response, model);
  const { text, cutOff } = readGeminiAnswer((await response.json()) as GeminiReply);
  if (cutOff) throw new AiFailure('Gemini’s answer was cut off before it finished. Try again.');
  try {
    const parsed = JSON.parse(text) as Partial<GeminiReceipt>;
    return {
      merchant: typeof parsed.merchant === 'string' ? parsed.merchant : null,
      date: typeof parsed.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(parsed.date) ? parsed.date : null,
      items: (Array.isArray(parsed.items) ? parsed.items : []).filter(
        (it) => it && typeof it.description === 'string' && typeof it.amount === 'number' && Number.isFinite(it.amount),
      ),
      tax: typeof parsed.tax === 'number' ? parsed.tax : null,
      total: typeof parsed.total === 'number' ? parsed.total : null,
    };
  } catch {
    throw new AiFailure('Gemini’s answer could not be read. Try again.');
  }
}

/**
 * How much Gemini should "think" before answering a short, structured request such as Ask Tally's:
 * as little as it allows. At 'low', gemini-3.5-flash still took over 60 s on staging (2026-12-03).
 * Gemini 3 and later take a level; 2.5 Flash takes a token budget; other models get the default.
 */
export function quickThinking(model: string): Record<string, string | number> | undefined {
  const m = /^gemini-(\d+)(?:\.(\d+))?-(flash|pro)/.exec(model);
  if (!m) return undefined;
  const major = Number(m[1]);
  if (major >= 3) return { thinkingLevel: m[3] === 'pro' ? 'low' : 'minimal' };
  if (major === 2 && m[2] === '5' && m[3] === 'flash') return { thinkingBudget: 0 };
  return undefined;
}

/**
 * Ask Tally waits in the page, so it gives up much sooner than the background answers; the
 * built-in reader then still handles one-time income and spending. Only `geminiJson` (Ask Tally)
 * uses this: the News feed briefing, the daily joke, Cash flow ideas and receipts keep
 * GEMINI_TIMEOUT_MS (240 s), since they run in the background or need the time.
 */
export const QUICK_TIMEOUT_MS = 25_000;

/** The model for Ask Tally: GEMINI_ASSISTANT_MODEL (a faster one, if wanted), else the usual one. */
export const quickModel = () => setting('GEMINI_ASSISTANT_MODEL') || setting('GEMINI_MODEL') || DEFAULT_MODEL;

/** Card lookups use Google Search, which a free key may only allow on some models: `GEMINI_LOOKUP_MODEL` picks one. */
export const lookupModel = () => setting('GEMINI_LOOKUP_MODEL') || setting('GEMINI_MODEL') || DEFAULT_MODEL;

/**
 * Asks Gemini for JSON that fits `schema` and waits for it (Ask Tally: a sentence → actions).
 * Returns the parsed answer; throws AiFailure when Gemini isn't set up, fails or answers nonsense.
 * How long it took goes to the server log, so a slow model shows in Vercel.
 */
export async function geminiJson(prompt: string, schema: object): Promise<unknown> {
  if (!geminiConfigured()) throw new AiFailure('Gemini is not set up.');
  const model = quickModel();
  const started = Date.now();
  const post = async (thinking: Record<string, string | number> | undefined) => {
    try {
      return await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-goog-api-key': setting('GEMINI_API_KEY') },
        body: JSON.stringify({
          contents: [{ parts: [{ text: prompt }] }],
          generationConfig: {
            temperature: 0,
            maxOutputTokens: MAX_OUTPUT_TOKENS,
            responseMimeType: 'application/json',
            responseSchema: schema,
            ...(thinking && { thinkingConfig: thinking }),
          },
        }),
        signal: AbortSignal.timeout(QUICK_TIMEOUT_MS),
      });
    } catch (error) {
      console.error(`Gemini JSON gave up after ${Date.now() - started} ms (model ${model})`);
      throw unreachable(error, model);
    }
  };
  const thinking = quickThinking(model);
  let response = await post(thinking);
  // A model that doesn't take the 'minimal' level says so at once: ask again at 'low'.
  if (response.status === 400 && thinking?.thinkingLevel === 'minimal' && /thinking/i.test(await response.clone().text())) {
    console.error(`Gemini refused thinkingLevel minimal (model ${model}); retrying with low`);
    response = await post({ thinkingLevel: 'low' });
  }
  if (!response.ok) await failFrom(response, model);
  const { text, cutOff } = readGeminiAnswer((await response.json()) as GeminiReply);
  console.log(`Gemini JSON answered in ${Date.now() - started} ms (model ${model})`);
  if (cutOff) throw new AiFailure('Gemini’s answer was cut off before it finished. Try again.');
  try {
    return JSON.parse(text);
  } catch {
    throw new AiFailure('Gemini’s answer could not be read. Try again.');
  }
}
