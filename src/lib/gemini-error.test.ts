import { describe, expect, it } from 'vitest';
import { describeGeminiError, geminiSaid, searchRefused } from './gemini-error';

const reply = (code: number, status: string, message: string, reason?: string) =>
  JSON.stringify({
    error: {
      code,
      message,
      status,
      details: reason ? [{ '@type': 'type.googleapis.com/google.rpc.ErrorInfo', reason, domain: 'googleapis.com' }] : [],
    },
  });

describe('describeGeminiError', () => {
  it('says a key is invalid only when Gemini says so', () => {
    const e = describeGeminiError(400, reply(400, 'INVALID_ARGUMENT', 'API key not valid. Please pass a valid API key.', 'API_KEY_INVALID'), 'gemini-3.5-flash');
    expect(e.reason).toBe('API_KEY_INVALID');
    expect(e.message).toMatch(/not valid/);
  });

  it('tells a bad request apart from a bad key (bug #21)', () => {
    const e = describeGeminiError(400, reply(400, 'INVALID_ARGUMENT', 'Invalid value at generation_config.max_output_tokens'), 'gemini-3.5-flash');
    expect(e.reason).toBe('INVALID_ARGUMENT');
    expect(e.message).not.toMatch(/key/i);
    expect(e.message).toMatch(/max_output_tokens/);
  });

  it('points at the key restriction when the server is blocked', () => {
    const e = describeGeminiError(403, reply(403, 'PERMISSION_DENIED', 'Requests from referer <empty> are blocked.', 'API_KEY_HTTP_REFERRER_BLOCKED'), 'm');
    expect(e.message).toMatch(/restriction to None/);
    expect(describeGeminiError(403, reply(403, 'PERMISSION_DENIED', 'blocked', 'API_KEY_SERVICE_BLOCKED'), 'm').message).toMatch(/Generative Language API/);
    expect(describeGeminiError(403, reply(403, 'PERMISSION_DENIED', 'disabled', 'SERVICE_DISABLED'), 'm').message).toMatch(/turned off/);
  });

  it('names the model when Gemini does not offer it', () => {
    const e = describeGeminiError(404, reply(404, 'NOT_FOUND', 'models/gemini-2.5-flash is not found'), 'gemini-2.5-flash');
    expect(e.message).toMatch(/"gemini-2.5-flash"/);
    expect(e.message).toMatch(/GEMINI_MODEL/);
  });

  it('handles the free limit and replies that are not JSON', () => {
    expect(describeGeminiError(429, reply(429, 'RESOURCE_EXHAUSTED', 'quota'), 'm').message).toMatch(/free limit/);
    const e = describeGeminiError(502, '<html>Bad gateway</html>', 'm');
    expect(e.reason).toBe('HTTP_502');
    expect(e.message).toMatch(/problem \(502\)/);
  });

  it('never repeats a key that Gemini echoes back', () => {
    const key = 'AIzaSyA1234567890abcdefghijklmnopqrstu';
    const e = describeGeminiError(403, reply(403, 'PERMISSION_DENIED', `Key ${key} is suspended`), 'm');
    expect(e.message).not.toContain(key);
  });
});

describe('search refusals', () => {
  const body = (status: string, message: string) => JSON.stringify({ error: { status, message } });
  it('counts a quota refusal or a rejected search tool, not other mistakes', () => {
    expect(searchRefused(429, body('RESOURCE_EXHAUSTED', 'Quota exceeded'))).toBe(true);
    expect(searchRefused(400, body('INVALID_ARGUMENT', 'Search Grounding is not supported for this model.'))).toBe(true);
    expect(searchRefused(400, body('INVALID_ARGUMENT', 'API key not valid. Please pass a valid API key.'))).toBe(false);
    expect(searchRefused(500, body('INTERNAL', 'tool failed'))).toBe(false);
    expect(searchRefused(403, 'not json')).toBe(false);
  });
  it('quotes Gemini’s words without a key', () => {
    expect(geminiSaid(body('X', 'bad key AIzaSyA1234567890abcdefghijk here'))).toBe('bad key … here');
  });
});
