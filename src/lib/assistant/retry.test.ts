import { describe, expect, it } from 'vitest';
import { canRetry, nothingChanged } from './retry';

describe('nothingChanged', () => {
  it('says nothing changed and offers Try again for a busy, slow or unreachable Gemini', () => {
    for (const kind of ['busy', 'slow', 'offline', 'limit']) {
      const text = nothingChanged(kind, 'Gemini had a problem (503).');
      expect(text).toMatch(/nothing was changed/);
      expect(text).not.toMatch(/503/);
      expect(canRetry(text)).toBe(true);
    }
  });

  it('keeps the fix for a setup problem', () => {
    expect(nothingChanged('setup', 'Gemini says the key in GEMINI_API_KEY is not valid.')).toBe(
      'Gemini couldn’t read that, so nothing was changed. Gemini says the key in GEMINI_API_KEY is not valid.',
    );
  });

  it('only offers Try again when it could help', () => {
    expect(canRetry('Ask Tally is turned off. Turn it on in Settings → Features.')).toBe(false);
    expect(canRetry('Tally couldn’t reach a service it needed. Wait a minute and try again.')).toBe(true);
  });
});
