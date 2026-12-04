import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { aiRequests, aiSuggestions, notifications, user } from '@/db/schema';
import { AiFailure } from './ai';
import { AI_REQUEST_STALE_MS, aiState, beginAiRequest, forBrowser, runAiRequest, type AiNotices } from './ai-requests';
import { newsBriefing, newsBriefingState, savedNewsBriefing } from './news';
import { testDb } from './test-db';

const TODAY = '2026-12-02';
const TOPIC = `news:${TODAY}`;
const notices: AiNotices = {
  ready: { title: 'Your briefing is ready', body: 'Open News feed.', url: '/news' },
  failed: (error) => ({ title: 'Your briefing didn’t finish', body: error, url: '/news' }),
};
const noPush = async () => undefined;

async function setup() {
  const db = await testDb();
  await db.insert(user).values({ id: 'A', name: 'A', email: 'a@x.test' });
  return db;
}

const saved = (db: Awaited<ReturnType<typeof setup>>) => () => savedNewsBriefing(db, TODAY);

describe('background Gemini requests (bug #21)', () => {
  it('saves the answer, then notifies the person who asked', async () => {
    const db = await setup();
    const request = await beginAiRequest(db, TOPIC, 'A');
    expect(request.started).toBe(true);
    expect((await aiState(db, TOPIC, saved(db))).status).toBe('running');

    const ai = { model: 'slow', suggest: async () => '### Today\n* All quiet.' };
    expect(await runAiRequest(db, request.id, () => newsBriefing(db, ai, 'prompt', TODAY, { refresh: true }), notices, noPush)).toBe('done');

    const state = forBrowser(await aiState(db, TOPIC, saved(db)));
    expect(state).toMatchObject({ status: 'done', result: { text: '### Today\n* All quiet.', cached: true } });
    if (state.status === 'done') expect(typeof state.result.createdAt).toBe('string');
    const inbox = await db.select().from(notifications).where(eq(notifications.userId, 'A'));
    expect(inbox.map((n) => [n.title, n.url])).toEqual([['Your briefing is ready', '/news']]);
  });

  it('reuses a request still being written instead of asking Gemini twice', async () => {
    const db = await setup();
    const first = await beginAiRequest(db, TOPIC, 'A');
    const second = await beginAiRequest(db, TOPIC, 'A');
    expect(second).toEqual({ id: first.id, started: false });
  });

  it('says why it failed, and notifies with that reason', async () => {
    const db = await setup();
    const request = await beginAiRequest(db, TOPIC, 'A');
    const failing = async () => {
      throw new AiFailure('Gemini had a problem (503: overloaded). Try again in a few minutes.');
    };
    expect(await runAiRequest(db, request.id, failing, notices, noPush)).toBe('failed');

    expect(await aiState(db, TOPIC, saved(db))).toEqual({ status: 'failed', error: 'Gemini had a problem (503: overloaded). Try again in a few minutes.' });
    const [notice] = await db.select().from(notifications);
    expect(notice).toMatchObject({ title: 'Your briefing didn’t finish', body: 'Gemini had a problem (503: overloaded). Try again in a few minutes.' });
    // Asking again starts a new request.
    expect((await beginAiRequest(db, TOPIC, 'A')).started).toBe(true);
  });

  it('keeps showing a saved answer when only an older request failed', async () => {
    const db = await setup();
    const old = await beginAiRequest(db, TOPIC, 'A', new Date('2026-12-02T08:00:00Z'));
    await runAiRequest(db, old.id, async () => Promise.reject(new Error('boom')), null);
    await db.insert(aiSuggestions).values({ topic: TOPIC, fingerprint: 'f', content: 'Saved later', model: 'm', createdAt: new Date('2026-12-02T09:00:00Z') });
    expect(await aiState(db, TOPIC, saved(db))).toMatchObject({ status: 'done', result: { text: 'Saved later' } });
  });

  it('treats a request cut off by the server as failed, and lets a new one start', async () => {
    const db = await setup();
    const startedAt = new Date('2026-12-02T08:00:00Z');
    const old = await beginAiRequest(db, TOPIC, 'A', startedAt);
    const later = new Date(startedAt.getTime() + AI_REQUEST_STALE_MS + 1000);

    expect(await aiState(db, TOPIC, saved(db), later)).toEqual({ status: 'failed', error: 'Gemini took too long to answer. Try again.' });
    const next = await beginAiRequest(db, TOPIC, 'A', later);
    expect(next.started).toBe(true);
    const [row] = await db.select().from(aiRequests).where(eq(aiRequests.id, old.id));
    expect(row?.status).toBe('failed');
  });

  it('sends no notice for background work nobody asked for', async () => {
    const db = await setup();
    const request = await beginAiRequest(db, 'joke:2026-12-02', null);
    await runAiRequest(db, request.id, async () => undefined, notices, noPush);
    expect(await db.select().from(notifications)).toEqual([]);
  });

  it('shows nothing before anyone asks', async () => {
    const db = await setup();
    expect(await newsBriefingState(db, TODAY)).toEqual({ status: 'none' });
  });
});
