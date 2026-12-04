import { createHash } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { describe, expect, it, vi } from 'vitest';
import { accounts, notifications, user } from '@/db/schema';
import { CARD_PRODUCTS } from '@/lib/card-catalog';
import { toData, type CardProductData } from '@/lib/card-product-data';
import { writeSharedFile } from '@/lib/shared-cards';
import { applyCardUpdate, cardProductData, listCardProducts, pendingCardUpdates, resetCardProduct, saveCardProduct } from './card-products';
import type { CardResearchPort } from './card-research';
import { recheckCards, setCardProduct } from './card-review';
import { createFakePlaid, tx } from './fake-plaid';
import { setFeatures } from './mutations';
import { refreshSharedCards, sharedCardFeedState, type SharedFetcher } from './shared-cards';
import { connectItem } from './sync';
import { testDb } from './test-db';

const opts = { today: '2026-11-17', now: new Date('2026-11-17T12:00:00Z') };
const today = '2026-12-05';
const reserve = toData(CARD_PRODUCTS.find((p) => p.key === 'sapphire_reserve')!);
const gold: CardProductData = { ...reserve, key: 'amex_gold', name: 'American Express Gold Card', issuer: 'American Express', annualFeeCents: 32_500 };

async function setup({ featureOn = true } = {}) {
  const db = await testDb();
  const fake = createFakePlaid();
  fake.add(tx({ transaction_id: 'fee', account_id: 'acc_card', amount: 795, date: '2026-02-01', name: 'ANNUAL MEMBERSHIP FEE' }));
  await connectItem(db, fake.port, 'public-bank', 'banking', opts);
  const [card] = await db.select().from(accounts).where(eq(accounts.name, 'Sapphire Card'));
  await setCardProduct(db, card!.id, 'sapphire_reserve');
  if (featureOn) {
    await db.insert(user).values({ id: 'on', name: 'On', email: 'on@x.test' });
    await setFeatures(db, 'on', ['cardReview']);
  }
  return { db, cardId: card!.id };
}

/** GitHub, serving `cards` with an ETag; answers 304 when asked with the same ETag. */
function github(cards: () => CardProductData[] | string, status = 200) {
  const asked: { url: string; etag: string | null }[] = [];
  const fetcher = vi.fn<SharedFetcher>(async (url, init) => {
    const etag = (init.headers as Record<string, string>)['if-none-match'] ?? null;
    asked.push({ url, etag });
    const body = cards();
    const text = typeof body === 'string' ? body : writeSharedFile(body, '2026-12-04');
    const tag = `"${createHash('sha1').update(text).digest('hex')}"`;
    if (etag === tag) return new Response(null, { status: 304 });
    return new Response(text, { status, headers: { etag: tag } });
  });
  return { fetcher, asked };
}

describe('the shared card list', () => {
  it('does nothing when turned off or nobody uses Card fees vs. benefits', async () => {
    const { db } = await setup({ featureOn: false });
    const { fetcher } = github(() => [reserve]);
    expect(await refreshSharedCards(db, { today, repo: null, fetcher })).toBe('off');
    expect(await refreshSharedCards(db, { today, repo: 'me/cards', fetcher })).toBe('feature-off');
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('downloads the list: new cards appear, changed cards in use are updated and everyone hears once', async () => {
    const { db } = await setup();
    let fee = reserve.annualFeeCents;
    const { fetcher, asked } = github(() => [{ ...reserve, annualFeeCents: fee }, gold]);
    const send = vi.fn(async () => undefined);
    // Same as the shipped list: nothing to tell anyone.
    expect(await refreshSharedCards(db, { today, repo: 'me/cards', fetcher, send })).toBe('updated:2');
    expect(asked[0]).toEqual({ url: 'https://raw.githubusercontent.com/me/cards/main/cards.json', etag: null });
    const { info } = await listCardProducts(db);
    expect(info.get('sapphire_reserve')).toMatchObject({ source: 'shared', shared: true, bundled: true });
    expect(info.get('amex_gold')).toMatchObject({ source: 'shared', shared: true, bundled: false, name: 'American Express Gold Card' });
    expect(info.get('venture_x')).toMatchObject({ source: 'bundled', shared: false });
    expect(await db.select().from(notifications)).toHaveLength(0);
    expect(await sharedCardFeedState(db)).toMatchObject({ repo: 'me/cards', cardCount: 2, updatedOn: '2026-12-04', error: null, etag: expect.any(String) });

    // Unchanged on GitHub: asked with the ETag, nothing downloaded.
    expect(await refreshSharedCards(db, { today, repo: 'me/cards', fetcher, send })).toBe('unchanged');
    expect(asked[1]!.etag).toBe((await sharedCardFeedState(db))!.etag);

    fee = 89_500;
    expect(await refreshSharedCards(db, { today, repo: 'me/cards', fetcher, send })).toBe('updated:2');
    expect((await cardProductData(db, 'sapphire_reserve'))!.annualFeeCents).toBe(89_500);
    const notices = await db.select().from(notifications).where(eq(notifications.userId, 'on'));
    expect(notices).toEqual([
      expect.objectContaining({ title: 'Chase Sapphire Reserve: benefits updated', url: '/accounts/cards/products/sapphire_reserve', tag: 'card-shared-sapphire_reserve-2026-12-04' }),
    ]);
    expect(notices[0]!.body).toMatch(/^Annual fee\. From the shared card list/);
  });

  it('a household’s own edit wins until it goes back to the shared one; Gemini leaves shared cards alone', async () => {
    const { db } = await setup();
    const { fetcher } = github(() => [{ ...reserve, annualFeeCents: 89_500 }]);
    await refreshSharedCards(db, { today, repo: 'me/cards', fetcher });
    await saveCardProduct(db, { ...reserve, annualFeeCents: 70_000 }, 'edited', null);
    expect((await listCardProducts(db)).info.get('sapphire_reserve')).toMatchObject({ source: 'edited', shared: true });
    expect((await cardProductData(db, 'sapphire_reserve'))!.annualFeeCents).toBe(70_000);
    await resetCardProduct(db, 'sapphire_reserve');
    expect((await cardProductData(db, 'sapphire_reserve'))!.annualFeeCents).toBe(89_500);

    // A Gemini re-check would only second-guess the shared list.
    const research: CardResearchPort = { model: 'fake', research: vi.fn() };
    expect(await recheckCards(db, research, '2027-02-01', undefined, new Date('2027-02-01T13:00:00Z'))).toBe('nothing-due');
    expect(research.research).not.toHaveBeenCalled();
  });

  it('a Gemini finding applied to a shared card is kept as the household’s edit, so it isn’t hidden', async () => {
    const { db } = await setup();
    await refreshSharedCards(db, { today, repo: 'me/cards', fetcher: github(() => [reserve]).fetcher });
    const { cardProductUpdates } = await import('@/db/schema');
    await db.insert(cardProductUpdates).values({ productKey: 'sapphire_reserve', kind: 'recheck', data: { ...reserve, annualFeeCents: 99_500 }, sources: [], notes: [] });
    const [waiting] = await pendingCardUpdates(db);
    await applyCardUpdate(db, waiting!.id, null);
    expect((await listCardProducts(db)).info.get('sapphire_reserve')).toMatchObject({ source: 'edited' });
    expect((await cardProductData(db, 'sapphire_reserve'))!.annualFeeCents).toBe(99_500);
  });

  it('a failed download keeps the list from before and says why; a card dropped from the list falls back', async () => {
    const { db } = await setup();
    let body: CardProductData[] | string = [{ ...reserve, annualFeeCents: 89_500 }, gold];
    let status = 200;
    const fetcher = vi.fn<SharedFetcher>(async () => new Response(typeof body === 'string' ? body : writeSharedFile(body, '2026-12-04'), { status }));
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    await refreshSharedCards(db, { today, repo: 'me/cards', fetcher });

    body = '{"version":1,"updatedOn":"2026-12-05","cards":[]}';
    expect(await refreshSharedCards(db, { today, repo: 'me/cards', fetcher })).toBe('failed');
    status = 404;
    body = 'Not Found';
    expect(await refreshSharedCards(db, { today, repo: 'me/cards', fetcher })).toBe('failed');
    expect(await sharedCardFeedState(db)).toMatchObject({ cardCount: 2, updatedOn: '2026-12-04', error: expect.stringContaining('GitHub answered 404') });
    expect((await listCardProducts(db)).info.has('amex_gold')).toBe(true);

    status = 200;
    body = [{ ...reserve, annualFeeCents: 89_500 }, { ...gold, key: 'Bad Key' } as CardProductData];
    expect(await refreshSharedCards(db, { today, repo: 'me/cards', fetcher })).toBe('updated:1');
    const { info } = await listCardProducts(db);
    expect(info.has('amex_gold')).toBe(false);
    expect((await sharedCardFeedState(db))!.skipped).toEqual([expect.stringMatching(/^Bad Key: key/)]);
    quiet.mockRestore();
  });
});
