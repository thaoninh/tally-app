/**
 * What Ask Tally says when Gemini couldn't read a change (QA 2026-12-18: after a 503 a delete came
 * back as a different card). It says nothing was changed and that the words can be sent again; the
 * sheet keeps them in the box and shows Try again (`canRetry`).
 */
export function nothingChanged(kind: string, message: string): string {
  switch (kind) {
    case 'busy':
      return 'Gemini is busy right now, so nothing was changed. Your words are still in the box: tap Try again in a minute.';
    case 'slow':
      return 'Gemini took too long to answer, so nothing was changed. Your words are still in the box: tap Try again.';
    case 'offline':
      return 'Tally couldn’t reach Gemini, so nothing was changed. Your words are still in the box: tap Try again in a moment.';
    case 'limit':
      return 'Gemini’s free limit was reached, so nothing was changed. Your words are still in the box: tap Try again later.';
    default:
      return `Gemini couldn’t read that, so nothing was changed. ${message}`;
  }
}

/** Whether sending the same words again could work: the failure says to try again. */
export const canRetry = (error: string) => /\btry again\b/i.test(error);

/** The same, in the Tally agent's chat, where the words aren't kept in a box. */
export const CHANGE_NOT_READ = 'Gemini couldn’t read that change just now, so nothing was changed. Send it again in a minute.';
