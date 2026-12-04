import { afterEach, describe, expect, it, vi } from 'vitest';
import { AiFailure, failFrom, failureKind, GEMINI_TIMEOUT_MS, geminiJson, getAi, QUICK_TIMEOUT_MS, quickThinking, unreachable } from './ai';

const answer = (text: string) =>
  new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text }] }, finishReason: 'STOP' }] }), { status: 200 });

describe('quick Gemini answers (Ask Tally)', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it('keeps the long wait for background answers (News feed, Cash flow ideas); only Ask Tally gives up early', async () => {
    expect(GEMINI_TIMEOUT_MS).toBe(240_000);
    expect(QUICK_TIMEOUT_MS).toBe(25_000);
    vi.stubEnv('GEMINI_API_KEY', 'test-key');
    const timeout = vi.spyOn(AbortSignal, 'timeout');
    vi.stubGlobal('fetch', vi.fn(async () => answer('{"actions":[]}')));
    vi.spyOn(console, 'log').mockImplementation(() => undefined);
    await getAi().suggest('news prompt');
    expect(timeout).toHaveBeenLastCalledWith(240_000);
    await geminiJson('ask tally prompt', {});
    expect(timeout).toHaveBeenLastCalledWith(25_000);
  });

  it('asks for as little thinking as each model allows', () => {
    expect(quickThinking('gemini-3.5-flash')).toEqual({ thinkingLevel: 'minimal' });
    expect(quickThinking('gemini-3-pro-preview')).toEqual({ thinkingLevel: 'low' });
    expect(quickThinking('gemini-2.5-flash')).toEqual({ thinkingBudget: 0 });
    expect(quickThinking('gemini-2.0-flash')).toBeUndefined();
  });

  it('sends minimal thinking and the schema, using GEMINI_ASSISTANT_MODEL when set', async () => {
    vi.stubEnv('GEMINI_API_KEY', 'test-key');
    vi.stubEnv('GEMINI_ASSISTANT_MODEL', 'gemini-3.5-flash-lite');
    const fetchMock = vi.fn(async () => answer('{"actions":[]}'));
    vi.stubGlobal('fetch', fetchMock);
    vi.spyOn(console, 'log').mockImplementation(() => undefined);
    expect(await geminiJson('prompt', { type: 'OBJECT' })).toEqual({ actions: [] });
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toContain('/models/gemini-3.5-flash-lite:generateContent');
    const body = JSON.parse(String(init.body));
    expect(body.generationConfig).toMatchObject({ thinkingConfig: { thinkingLevel: 'minimal' }, responseSchema: { type: 'OBJECT' } });
  });

  it('asks again at low when the model refuses minimal', async () => {
    vi.stubEnv('GEMINI_API_KEY', 'test-key');
    vi.stubEnv('GEMINI_MODEL', 'gemini-3.5-flash');
    const refused = new Response(JSON.stringify({ error: { status: 'INVALID_ARGUMENT', message: 'thinking level minimal is not supported' } }), { status: 400 });
    const fetchMock = vi.fn().mockResolvedValueOnce(refused).mockResolvedValueOnce(answer('{"actions":[{"tool":"reply"}]}'));
    vi.stubGlobal('fetch', fetchMock);
    vi.spyOn(console, 'log').mockImplementation(() => undefined);
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    expect(await geminiJson('prompt', {})).toEqual({ actions: [{ tool: 'reply' }] });
    const second = JSON.parse(String((fetchMock.mock.calls[1] as unknown as [string, RequestInit])[1].body));
    expect(second.generationConfig.thinkingConfig).toEqual({ thinkingLevel: 'low' });
  });
});

describe('why Gemini failed', () => {
  it('sorts each failure into a kind the agent can word itself', async () => {
    expect(failureKind(503)).toBe('busy');
    expect(failureKind(500)).toBe('busy');
    expect(failureKind(429)).toBe('limit');
    expect(failureKind(400)).toBe('setup');
    expect(failureKind(404)).toBe('setup');
    const overloaded = new Response(JSON.stringify({ error: { code: 503, status: 'UNAVAILABLE', message: 'This model is currently experiencing high demand.' } }), { status: 503 });
    const error = await failFrom(overloaded, 'm').catch((e: unknown) => e);
    expect(error).toBeInstanceOf(AiFailure);
    expect((error as AiFailure).kind).toBe('busy');
    const timeout = Object.assign(new Error('t'), { name: 'TimeoutError' });
    expect(unreachable(timeout, 'm').kind).toBe('slow');
    expect(unreachable(new Error('fetch failed'), 'm').kind).toBe('offline');
    expect(new AiFailure('x').kind).toBe('other');
  });
});
