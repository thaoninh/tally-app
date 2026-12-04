/**
 * Turns Gemini's error reply into a message that says what is actually wrong. Gemini answers 400 both
 * for a bad key and for a bad request, and 403 for a key that is fine but restricted, so the HTTP
 * status alone can't tell "replace the key" from "change the model" or "loosen the key's limits".
 */

type GeminiErrorBody = {
  error?: {
    code?: number;
    message?: string;
    status?: string;
    details?: { reason?: string; metadata?: Record<string, string> }[];
  };
};

export type GeminiError = {
  /** Short code for the log: Gemini's reason or status, never the key. */
  reason: string;
  /** What the person sees. */
  message: string;
};

const keyHint = 'Check GEMINI_API_KEY in the Vercel settings.';

/** `status` is the HTTP status; `body` is the reply text, which may not be JSON. */
export function describeGeminiError(status: number, body: string, model: string): GeminiError {
  let parsed: GeminiErrorBody = {};
  try {
    parsed = JSON.parse(body) as GeminiErrorBody;
  } catch {
    // Not JSON: fall back on the status below.
  }
  const err = parsed.error ?? {};
  const reason = err.details?.find((d) => d.reason)?.reason ?? err.status ?? `HTTP_${status}`;
  // Gemini's own wording, trimmed, with anything that looks like a key taken out.
  const said = (err.message ?? '').replace(/AIza[0-9A-Za-z_-]{20,}/g, '…').slice(0, 200).trim();

  switch (reason) {
    case 'API_KEY_INVALID':
      return { reason, message: `Gemini says the key in GEMINI_API_KEY is not valid. Make a new key in Google AI Studio and paste it into Vercel.` };
    case 'API_KEY_EXPIRED':
      return { reason, message: `The key in GEMINI_API_KEY has expired. Make a new key in Google AI Studio and paste it into Vercel.` };
    case 'API_KEY_HTTP_REFERRER_BLOCKED':
    case 'API_KEY_IP_ADDRESS_BLOCKED':
    case 'API_KEY_ANDROID_APP_BLOCKED':
    case 'API_KEY_IOS_APP_BLOCKED':
      return {
        reason,
        message: `The Gemini key only works from certain websites or apps, so Tally's server is blocked. In Google Cloud → Credentials, set the key's application restriction to None.`,
      };
    case 'API_KEY_SERVICE_BLOCKED':
      return { reason, message: `The Gemini key isn't allowed to use the Gemini API. In Google Cloud → Credentials, add "Generative Language API" to the key's API restrictions.` };
    case 'SERVICE_DISABLED':
      return { reason, message: `The Gemini API is turned off in the key's Google Cloud project. Turn on "Generative Language API" there, or make the key in Google AI Studio.` };
  }

  if (status === 429) {
    return { reason, message: 'Gemini’s free limit was reached. Try again later, or copy the prompt into another AI app.' };
  }
  if (status === 404 || err.status === 'NOT_FOUND') {
    return { reason, message: `Gemini doesn't offer the model "${model}" to this key. Set GEMINI_MODEL in Vercel to a current model, or remove it to use Tally's default.` };
  }
  if (err.status === 'FAILED_PRECONDITION' && /location/i.test(said)) {
    return { reason, message: 'Gemini isn’t available from the server’s location.' };
  }
  if (status === 401 || status === 403) {
    return { reason, message: `Gemini refused the key (${status}${said ? `: ${said}` : ''}). ${keyHint}` };
  }
  return { reason, message: `Gemini had a problem (${status}${said ? `: ${said}` : ''}). Try again in a few minutes.` };
}

/** Gemini's own words from an error reply, trimmed, with anything that looks like a key taken out. */
export function geminiSaid(body: string): string {
  try {
    const parsed = JSON.parse(body) as GeminiErrorBody;
    return (parsed.error?.message ?? '').replace(/AIza[0-9A-Za-z_-]{20,}/g, '…').slice(0, 300).trim();
  } catch {
    return '';
  }
}

/**
 * Whether Gemini refused a request because of its Google Search tool. On a free key, search can have
 * its own small allowance (or none for some models), so it runs out (429) while plain answers still
 * work; some models also reject the tool outright (400/403 naming search or grounding).
 */
export function searchRefused(status: number, body: string): boolean {
  if (status === 429) return true;
  if (status !== 400 && status !== 403) return false;
  return /search|grounding|tool/i.test(geminiSaid(body));
}
