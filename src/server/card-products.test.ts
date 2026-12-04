import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { accounts, aiSuggestions, notifications, user } from '@/db/schema';
import { CARD_PRODUCTS } from '@/lib/card-catalog';
import { toData, type CardProductData } from '@/lib/card-product-data';
import {
  applyCardUpdate,
  cardProductData,
  dismissCardUpdate,
  listCardProducts,
  lookupCard,
  pendingCardUpdates,
  resetCardProduct,
  saveCardProduct,
} from './card-products';
import { SearchRefused, type CardResearchPort } from './card-research';
import { cardReview, recheckCards, setCardProduct } from './card-review';
import { createFakePlaid, tx } from './fake-plaid';
import { setFeatures } from './mutations';
import { connectItem } from './sync';
import { testDb } from './test-db';

const opts = { today: '2026-11-17', now: new Date('2026-11-17T12:00:00Z') };

async function setup() {
  const db = await testDb();
  const fake = createFakePlaid();
  fake.add(
    tx({ transaction_id: 'fee', account_id: 'acc_card', amount: 795, date: '2026-02-01', name: 'ANNUAL MEMBERSHIP FEE' }),
    tx({ transaction_id: 'cr1', account_id: 'acc_card', amount: -300, date: '2026-05-01', name: 'TRAVEL CREDIT $300/YEAR' }),
  );
  await connectItem(db, fake.port, 'public-bank', 'banking', opts);
  const [card] = await db.select().from(accounts).where(eq(accounts.name, 'Sapphire Card'));
  return { db, cardId: card!.id };
}

/** Gemini's answer for a card, in the lookup's dollar shape, from Tally's own data. */
function answerFor(d: CardProductData, over: Record<string, unknown> = {}) {
  return JSON.stringify({
    name: d.name,
    issuer: d.issuer,
    annualFeeDollars: d.annualFeeCents / 100,
    nameWords: [],
    pointValueCents: d.pointCents,
    pointsLabel: d.pointsLabel,
    baseRate: d.baseRate,
    earn: d.earn.map((e) => ({
      label: e.label,
      rate: e.rate,
      tallyCategories: e.categories ?? [],
      merchantWords: e.text ? e.text.split('|').map((w) => w.replace(/\\(.)/g, '$1')) : [],
      yearlySpendCapDollars: e.capSpendCents ? e.capSpendCents / 100 : null,
    })),
    benefits: d.benefits.map((b) => ({
      key: b.key,
      name: b.name,
      yearlyValueDollars: b.yearlyCents / 100,
      maxCountedDollars: b.capCents ? b.capCents / 100 : null,
      statementCreditWords: b.match ? b.match.split('|') : [],
      anniversaryPoints: b.anniversaryPoints ?? null,
      leavesNoTransaction: b.toggle ?? false,
      resets: b.resets,
      howToUse: b.how,
      endsOn: b.until ?? null,
      resetPeriod: b.period ?? 'none',
      mustActivate: b.activate ?? false,
    })),
    alsoIncluded: d.alsoIncluded,
    announcedChanges: [],
    officialPages: d.sources,
    notes: [],
    ...over,
  });
}

const research = (text: () => string): CardResearchPort & { calls: string[] } => {
  const calls: string[] = [];
  return {
    model: 'fake',
    calls,
    research: async (prompt) => (calls.push(prompt), { text: text(), sources: [{ title: 'chase.com', url: 'https://chase.com/x' }], searched: true }),
  };
};

/** Gemini with its web search refused: only answers when told it may answer without searching. */
const noSearch = (text: () => string): CardResearchPort & { calls: string[] } => {
  const calls: string[] = [];
  return {
    model: 'fake',
    calls,
    research: async (prompt, options) => {
      if (!options?.allowUnsearched) throw new SearchRefused('fake');
      calls.push(prompt);
      return { text: text(), sources: [], searched: false };
    },
  };
};

describe('card list', () => {
  it('starts as the list Tally ships with; an edit wins and can be undone', async () => {
    const { db, cardId } = await setup();
    const { products, info } = await listCardProducts(db);
    expect(products.map((p) => p.key)).toEqual(CARD_PRODUCTS.map((p) => p.key));
    expect(info.get('sapphire_reserve')).toMatchObject({ source: 'bundled', bundled: true });

    await setCardProduct(db, cardId, 'sapphire_reserve');
    const edited = { ...(await cardProductData(db, 'sapphire_reserve'))!, annualFeeCents: 89_500 };
    await saveCardProduct(db, edited, 'edited', null);
    expect((await listCardProducts(db)).info.get('sapphire_reserve')).toMatchObject({ source: 'edited' });
    // The page's numbers use the household's copy.
    const card = (await cardReview(db, '2026-11-17')).cards.find((c) => c.accountId === cardId)!;
    expect(card.catalog).toMatchObject({ key: 'sapphire_reserve', annualFeeCents: 89_500 });

    await expect(saveCardProduct(db, { ...edited, annualFeeCents: -5 }, 'edited', null)).rejects.toThrow();
    await resetCardProduct(db, 'sapphire_reserve');
    expect((await cardProductData(db, 'sapphire_reserve'))!.annualFeeCents).toBe(79_500);
    await expect(resetCardProduct(db, 'made_up')).rejects.toThrow(/nothing to go back to/);
  });

  it('looks up a new card; nothing changes until someone applies it, which makes it the card’s product', async () => {
    const { db, cardId } = await setup();
    const freedom: CardProductData = { ...toData(CARD_PRODUCTS[0]!), key: 'x', name: 'Chase Freedom Unlimited', issuer: 'Chase', annualFeeCents: 0 };
    const port = research(() => answerFor(freedom, { nameWords: ['Freedom Unlimited'] }));
    const result = await lookupCard(db, port, { name: 'Chase Freedom Unlimited', accountId: cardId, userId: null, today: '2026-11-17' });
    expect(result).toMatchObject({ status: 'proposed', key: 'chase_freedom_unlimited' });
    expect(port.calls[0]).toContain('"Chase Freedom Unlimited"');
    // The call counts toward the shared daily AI cap.
    expect(await db.select().from(aiSuggestions)).toHaveLength(1);
    expect((await listCardProducts(db)).info.has('chase_freedom_unlimited')).toBe(false);

    const [waiting] = await pendingCardUpdates(db);
    expect(waiting).toMatchObject({ kind: 'lookup', productKey: 'chase_freedom_unlimited', sources: [{ url: 'https://chase.com/x' }], current: null });
    await applyCardUpdate(db, waiting!.id, null);
    expect((await listCardProducts(db)).info.get('chase_freedom_unlimited')).toMatchObject({ source: 'lookup', bundled: false });
    const [card] = await db.select().from(accounts).where(eq(accounts.id, cardId));
    expect(card!.cardProduct).toBe('chase_freedom_unlimited');
    await expect(applyCardUpdate(db, waiting!.id, null)).rejects.toThrow(/already/);
    expect(await pendingCardUpdates(db)).toHaveLength(0);
  });

  it('re-checks a card: unchanged moves its checked date, a change waits and can be dismissed', async () => {
    const { db } = await setup();
    const current = (await cardProductData(db, 'venture_x'))!;
    let fee = current.annualFeeCents;
    const port = research(() => answerFor({ ...current, annualFeeCents: fee }));
    const first = await lookupCard(db, port, { key: 'venture_x', userId: null, today: '2026-12-20' });
    expect(first).toEqual({ status: 'unchanged', key: 'venture_x' });
    expect((await listCardProducts(db)).info.get('venture_x')).toMatchObject({ source: 'recheck', checkedOn: '2026-12-20' });

    fee = 49_500;
    const result = await lookupCard(db, port, { key: 'venture_x', userId: null, today: '2026-12-21' });
    expect(result).toMatchObject({ status: 'proposed', changes: [{ label: 'Annual fee', before: '$395', after: '$495' }] });
    // A newer re-check replaces the one still waiting.
    const again = await lookupCard(db, port, { key: 'venture_x', userId: null, today: '2026-12-22' });
    const waiting = await pendingCardUpdates(db);
    expect(waiting.map((w) => w.id)).toEqual([again.status === 'proposed' ? again.id : -1]);
    await dismissCardUpdate(db, waiting[0]!.id, null);
    expect((await cardProductData(db, 'venture_x'))!.annualFeeCents).toBe(39_500);
  });

  it('re-checks one card in use a month old a day, and tells everyone with the feature on', async () => {
    const { db, cardId } = await setup();
    await setCardProduct(db, cardId, 'sapphire_reserve');
    const current = (await cardProductData(db, 'sapphire_reserve'))!;
    const port = research(() => answerFor({ ...current, annualFeeCents: 89_500 }));

    expect(await recheckCards(db, null, '2027-01-10')).toBe('no-gemini');
    expect(await recheckCards(db, port, '2027-01-10')).toBe('feature-off');
    await db.insert(user).values({ id: 'on', name: 'On', email: 'on@x.test' });
    await setFeatures(db, 'on', ['cardReview']);
    // Checked 2026-12-04: not a month old yet on Dec 20.
    expect(await recheckCards(db, port, '2026-12-20')).toBe('nothing-due');
    expect(await recheckCards(db, port, '2027-01-10', undefined, new Date('2027-01-10T13:00:00Z'))).toBe('proposed:sapphire_reserve');
    const [notice] = await db.select().from(notifications).where(eq(notifications.userId, 'on'));
    expect(notice).toMatchObject({ title: 'Chase Sapphire Reserve: 1 benefit change to review', url: expect.stringMatching(/^\/accounts\/cards\/updates\/\d+$/) });
    // Waiting for someone: not looked up again.
    expect(await recheckCards(db, port, '2027-01-11', undefined, new Date('2027-01-11T13:00:00Z'))).toBe('nothing-due');
    expect(port.calls).toHaveLength(1);
  });

  it('without web search, a new card is still found but marked; a known card isn’t checked at all', async () => {
    const { db, cardId } = await setup();
    const freedom: CardProductData = { ...toData(CARD_PRODUCTS[0]!), key: 'x', name: 'Chase Freedom Unlimited', issuer: 'Chase', annualFeeCents: 0 };
    const port = noSearch(() => answerFor(freedom));
    const found = await lookupCard(db, port, { name: 'Chase Freedom Unlimited', accountId: cardId, userId: null, today: '2026-11-17' });
    expect(found).toMatchObject({ status: 'proposed', key: 'chase_freedom_unlimited' });
    const [waiting] = await pendingCardUpdates(db);
    expect(waiting).toMatchObject({ searched: false, sources: [] });

    // A known card: an answer from memory can't tell what changed lately, so nothing is asked or saved.
    const before = (await listCardProducts(db)).info.get('venture_x')!;
    await expect(lookupCard(db, port, { key: 'venture_x', userId: null, today: '2026-12-20' })).rejects.toBeInstanceOf(SearchRefused);
    expect((await listCardProducts(db)).info.get('venture_x')).toEqual(before);
    expect(await pendingCardUpdates(db)).toHaveLength(1);
    expect(await db.select().from(aiSuggestions)).toHaveLength(1);

    // The daily re-check says why it stopped, and tells no one.
    await setCardProduct(db, cardId, 'sapphire_reserve');
    await db.insert(user).values({ id: 'on', name: 'On', email: 'on@x.test' });
    await setFeatures(db, 'on', ['cardReview']);
    expect(await recheckCards(db, port, '2027-01-10', undefined, new Date('2027-01-10T13:00:00Z'))).toBe('no-search');
    expect(await db.select().from(notifications).where(eq(notifications.userId, 'on'))).toHaveLength(0);
  });
});
