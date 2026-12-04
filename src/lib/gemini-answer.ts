/** Gemini's generateContent reply, as far as Tally reads it. */
export type GeminiReply = {
  candidates?: { finishReason?: string; content?: { parts?: { text?: string; thought?: boolean }[] } }[];
};

/**
 * The answer's text, and whether Gemini stopped before finishing it. Gemini stops at
 * `maxOutputTokens` with finishReason "MAX_TOKENS", and its thinking counts toward that limit, so a
 * long think can leave a briefing ending mid-sentence (bug #26). Thought summaries are left out.
 */
export function readGeminiAnswer(reply: GeminiReply): { text: string; cutOff: boolean } {
  const candidate = reply.candidates?.[0];
  const text = (candidate?.content?.parts ?? [])
    .filter((p) => !p.thought)
    .map((p) => p.text ?? '')
    .join('')
    .trim();
  return { text, cutOff: candidate?.finishReason === 'MAX_TOKENS' };
}
