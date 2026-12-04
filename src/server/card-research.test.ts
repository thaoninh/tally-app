import { afterEach, describe, expect, it, vi } from 'vitest';
import { realCardResearch, SearchRefused } from './card-research';

const answer = (text: string, grounding?: { web: { uri: string; title: string } }[]) =>
  new Response(
    JSON.stringify({ candidates: [{ content: { parts: [{ text }] }, finishReason: 'STOP', groundingMetadata: { groundingChunks: grounding } }] }),
    { status: 200 },
  );
const quota = () =>
  new Response(JSON.stringify({ error: { code: 429, status: 'RESOURCE_EXHAUSTED', message: 'Quota exceeded for metric: search grounding' } }), { status: 429 });
const sent = (fetchMock: ReturnType<typeof vi.fn>, i: number) => {
  const [url, init] = fetchMock.mock.calls[i] as unknown as [string, RequestInit];
  return { url, body: JSON.parse(String(init.body)) as { contents: { parts: { text: string }[] }[]; tools?: unknown[] } };
};

describe('looking a card up with Gemini', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it('searches the web with GEMINI_LOOKUP_MODEL when set, and keeps the pages it used', async () => {
    vi.stubEnv('GEMINI_API_KEY', 'test-key');
    vi.stubEnv('GEMINI_MODEL', 'gemini-3.5-flash');
    vi.stubEnv('GEMINI_LOOKUP_MODEL', 'gemini-search-model');
    const fetchMock = vi.fn(async () => answer('{}', [{ web: { uri: 'https://chase.com/r', title: 'chase.com' } }]));
    vi.stubGlobal('fetch', fetchMock);
    const port = realCardResearch();
    expect(port.model).toBe('gemini-search-model');
    expect(await port.research('find it')).toEqual({ text: '{}', sources: [{ url: 'https://chase.com/r', title: 'chase.com' }], searched: true });
    expect(sent(fetchMock, 0).url).toContain('/models/gemini-search-model:');
    expect(sent(fetchMock, 0).body.tools).toEqual([{ google_search: {} }]);
  });

  it('when search is refused, answers a new card from what Gemini knows, marked not searched', async () => {
    vi.stubEnv('GEMINI_API_KEY', 'test-key');
    const fetchMock = vi.fn().mockResolvedValueOnce(quota()).mockResolvedValueOnce(answer('{"name":"x"}'));
    vi.stubGlobal('fetch', fetchMock);
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const result = await realCardResearch().research('find it', { allowUnsearched: true });
    expect(result).toEqual({ text: '{"name":"x"}', sources: [], searched: false });
    const second = sent(fetchMock, 1).body;
    expect(second.tools).toBeUndefined();
    expect(second.contents[0]!.parts[0]!.text).toMatch(/^find it\n\nYou can't search the web/);
    // The log says why, in Gemini's words, so a setup problem can be told from a busy day.
    expect(logged).toHaveBeenCalledWith(expect.stringContaining('Gemini search refused 429 (model gemini-3.5-flash): Quota exceeded for metric: search grounding'));
  });

  it('a known card’s check stops with a clear reason instead of guessing', async () => {
    vi.stubEnv('GEMINI_API_KEY', 'test-key');
    const fetchMock = vi.fn().mockResolvedValue(quota());
    vi.stubGlobal('fetch', fetchMock);
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const error = await realCardResearch().research('check it').catch((e: unknown) => e);
    expect(error).toBeInstanceOf(SearchRefused);
    expect((error as Error).message).toMatch(/GEMINI_LOOKUP_MODEL.*billing.*by hand/);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('other failures keep their own message and don’t retry', async () => {
    vi.stubEnv('GEMINI_API_KEY', 'test-key');
    const bad = new Response(JSON.stringify({ error: { code: 400, status: 'INVALID_ARGUMENT', details: [{ reason: 'API_KEY_INVALID' }] } }), { status: 400 });
    const fetchMock = vi.fn().mockResolvedValue(bad);
    vi.stubGlobal('fetch', fetchMock);
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    await expect(realCardResearch().research('find it', { allowUnsearched: true })).rejects.toThrow(/key in GEMINI_API_KEY is not valid/);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('when even the plain answer runs out, says the free limit was reached', async () => {
    vi.stubEnv('GEMINI_API_KEY', 'test-key');
    vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(quota()).mockResolvedValueOnce(quota()));
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const error = await realCardResearch().research('find it', { allowUnsearched: true }).catch((e: unknown) => e);
    expect(error).not.toBeInstanceOf(SearchRefused);
    expect((error as Error).message).toMatch(/free limit was reached/);
  });
});
