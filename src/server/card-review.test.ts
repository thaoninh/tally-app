import { describe, expect, it } from 'vitest';
import type { AiPort } from './ai';
import { eq } from 'drizzle-orm';
import { notifications, pushSubscriptions, user } from '@/db/schema';
import { cardAdvice, cardAdviceState, cardPrompt, cardReview, cardWarningsToday, notifyCardWarnings, setCardPerk, setCardProduct } from './card-review';
import { setFeatures } from './mutations';
import { flows } from './data';
import { createFakePlaid, tx } from './fake-plaid';
import { connectItem } from './sync';
import { testDb } from './test-db';

const opts = { today: '2026-11-17', now: new Date('2026-11-17T12:00:00Z') };

async function setup() {
  const db = await testDb();
  const fake = createFakePlaid();
  fake.add(
    tx({ transaction_id: 'fee', account_id: 'acc_card', amount: 95, date: '2026-02-01', name: 'ANNUAL MEMBERSHIP FEE' }),
    tx({ transaction_id: 'cr1', account_id: 'acc_card', amount: -50, date: '2026-05-01', name: 'Travel Credit Statement Credit' }),
    tx({ transaction_id: 'cr2', account_id: 'acc_card', amount: -10, date: '2026-06-01', name: 'Points Redemption' }),
    tx({ transaction_id: 'buy', account_id: 'acc_card', amount: 300, date: '2026-06-02', name: 'WHOLE FOODS #1', merchant_name: 'Whole Foods', personal_finance_category: { primary: 'FOOD_AND_DRINK', detailed: 'FOOD_AND_DRINK_GROCERIES' } }),
    tx({ transaction_id: 'old', account_id: 'acc_card', amount: 95, date: '2025-10-01', name: 'ANNUAL MEMBERSHIP FEE' }),
  );
  await connectItem(db, fake.port, 'public-bank', 'banking', opts);
  return db;
}

describe('card review', () => {
  it('covers the last 12 months and agrees with Cash flow’s card benefits', async () => {
    const db = await setup();
    const review = await cardReview(db, '2026-11-17');
    expect(review.from).toBe('2025-11-18');
    const card = review.cards.find((c) => c.name === 'Sapphire Card')!;
    expect(card).toMatchObject({ feeCents: 9500, benefitsCents: 6000, verdict: 'partly', coveredPercent: 63, spendingCents: 30000 });
    const benefits = (await flows(db, review.from, review.to)).filter((r) => r.kind === 'income' && r.area === 'card_benefit').reduce((s, r) => s + r.cents, 0);
    expect(review.cards.reduce((s, c) => s + c.benefitsCents, 0) + review.elsewhereCents).toBe(benefits);
    expect(review.cards.find((c) => c.name === 'Everyday Checking')).toBeUndefined();
  });

  it('asks Gemini once for the same numbers and saves the answer', async () => {
    const db = await setup();
    const calls: string[] = [];
    const ai: AiPort = { model: 'fake', suggest: async (p) => (calls.push(p), 'Keep it') };
    const first = await cardAdvice(db, ai, '2026-11-17');
    expect(first).toMatchObject({ text: 'Keep it', cached: false });
    expect(calls[0]).toContain('Annual fee charged: $95');
    const again = await cardAdvice(db, ai, '2026-11-17');
    expect(again.cached).toBe(true);
    expect(calls).toHaveLength(1);
    const state = await cardAdviceState(db, await cardPrompt(db, '2026-11-17'));
    expect(state).toMatchObject({ status: 'done', result: { text: 'Keep it' } });
  });

  it('saves which card it is and which perks are used, and refuses non-cards', async () => {
    const db = await setup();
    const card = (await cardReview(db, '2026-11-17')).cards.find((c) => c.name === 'Sapphire Card')!;
    expect(card.catalog).toBeNull();
    await setCardProduct(db, card.accountId, 'sapphire_reserve');
    await setCardPerk(db, card.accountId, 'apple', true, null);
    let again = (await cardReview(db, '2026-11-17')).cards.find((c) => c.accountId === card.accountId)!;
    expect(again.catalog).toMatchObject({ key: 'sapphire_reserve', guessed: false });
    expect(again.catalog!.benefits.find((b) => b.key === 'apple')).toMatchObject({ status: 'using', valueCents: 32_400 });
    expect(await cardPrompt(db, '2026-11-17')).toContain('Apple TV+ and Apple Music: household says they use it, $324 counted');
    await setCardPerk(db, card.accountId, 'apple', null, null);
    await setCardProduct(db, card.accountId, null);
    again = (await cardReview(db, '2026-11-17')).cards.find((c) => c.accountId === card.accountId)!;
    expect(again.catalog).toBeNull();
    await expect(setCardProduct(db, card.accountId, 'nope')).rejects.toThrow('Unknown card');
    const checking = (await db.query.accounts.findMany()).find((a) => a.type === 'checking')!;
    await expect(setCardPerk(db, checking.id, 'apple', true, null)).rejects.toThrow('not a credit card');
  });
});

describe('card warnings', () => {
  it('tells everyone with the feature on once per warning, with one push a day', async () => {
    const db = await setup();
    const card = (await cardReview(db, '2026-11-17')).cards.find((c) => c.name === 'Sapphire Card')!;
    await setCardProduct(db, card.accountId, 'sapphire_reserve');
    await db.insert(user).values([
      { id: 'on', name: 'On', email: 'on@x.test' },
      { id: 'off', name: 'Off', email: 'off@x.test' },
    ]);
    await setFeatures(db, 'on', ['cardReview']);
    await db.insert(pushSubscriptions).values({ userId: 'on', endpoint: 'https://push.test/1', p256dh: 'k', auth: 'a' });
    const pushes: string[] = [];
    const send = async (_: unknown, payload: string) => void pushes.push(payload);

    const tags = (await cardWarningsToday(db, '2026-11-17')).map((w) => w.tag);
    // $95 charged on a card Tally lists at $795; the 2026-only hotel credit ends in 44 days; perks to turn on.
    expect(tags).toEqual([
      `card-ending-${card.accountId}-select_hotels-2026-12-31-60`,
      `card-fee-changed-${card.accountId}-2026-02-01`,
      `card-activate-${card.accountId}-apple-dashpass-lounges`,
    ]);
    expect(await notifyCardWarnings(db, '2026-11-17', send)).toBe(3);
    expect(await notifyCardWarnings(db, '2026-11-18', send)).toBe(0);
    const saved = await db.select().from(notifications).where(eq(notifications.userId, 'on'));
    expect(saved.map((n) => n.tag).sort()).toEqual([...tags].sort());
    expect(saved.every((n) => n.url === '/accounts/cards')).toBe(true);
    expect(await db.select().from(notifications).where(eq(notifications.userId, 'off'))).toHaveLength(0);
    expect(pushes).toHaveLength(1);
    expect(JSON.parse(pushes[0]!)).toMatchObject({ title: '3 things to watch on your cards', url: '/accounts/cards' });

    // Marking the perks answers that warning. Closer to Dec 31: the hotel credit's 14-day stage, and
    // the half-year credits not used since Jul 1.
    for (const key of ['apple', 'dashpass', 'lounges']) await setCardPerk(db, card.accountId, key, false, null);
    expect(await notifyCardWarnings(db, '2026-12-20', send)).toBe(4);
    const later = (await db.select().from(notifications).where(eq(notifications.userId, 'on'))).map((n) => n.tag);
    expect(later).toEqual(
      expect.arrayContaining([
        `card-ending-${card.accountId}-select_hotels-2026-12-31-14`,
        `card-reset-${card.accountId}-the_edit-2026-12-31-30`,
        `card-reset-${card.accountId}-dining-2026-12-31-30`,
        `card-reset-${card.accountId}-stubhub-2026-12-31-30`,
      ]),
    );
    expect(later.some((t) => t?.startsWith(`card-activate-`) && t !== tags[2])).toBe(false);
    expect(JSON.parse(pushes[1]!).title).toBe('4 things to watch on your cards');
  });
});
