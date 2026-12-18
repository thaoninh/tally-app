import { describe, expect, it } from 'vitest';
import { accounts, rules, transactions } from '@/db/schema';
import { listCategories, listTransactions } from './data';
import { reviewSuggestions } from './review';
import { testDb } from './test-db';

describe('Review queue suggestions (QA 2026-12-17 #25)', () => {
  it('suggests from a rule, then from how the merchant was filed before, then from Plaid, only categories that fit', async () => {
    const db = await testDb();
    const cats = await listCategories(db);
    const id = (name: string) => cats.find((c) => c.name === name && c.parentId === null)!.id;
    const [card] = await db.insert(accounts).values({ name: 'Visa', type: 'credit_card' }).returning({ id: accounts.id });
    const accountId = card!.id;
    await db.insert(transactions).values([
      // History: Blue Bottle was filed as Coffee twice.
      { accountId, date: '2026-11-01', amountCents: -500, name: 'BLUE BOTTLE 12', categoryId: id('Coffee'), categorizedBy: 'user' },
      { accountId, date: '2026-11-08', amountCents: -550, name: 'BLUE BOTTLE 13', categoryId: id('Coffee'), categorizedBy: 'user' },
      // Waiting for review:
      { accountId, date: '2026-12-01', amountCents: -600, name: 'BLUE BOTTLE 14' },
      { accountId, date: '2026-12-02', amountCents: -4200, name: 'FIGMA INC' },
      { accountId, date: '2026-12-03', amountCents: -3000, name: 'SOME DINER', plaidCategory: 'FOOD_AND_DRINK_RESTAURANT' },
      { accountId, date: '2026-12-04', amountCents: 3000, name: 'SOME DINER REFUND', plaidCategory: 'FOOD_AND_DRINK_RESTAURANT' },
      { accountId, date: '2026-12-05', amountCents: -100, name: 'UNKNOWN THING' },
    ]);
    await db.insert(rules).values({ match: 'figma', categoryId: id('Subscriptions') });
    const rows = await listTransactions(db, { review: true });
    const byName = new Map(rows.map((r) => [r.name, r.id]));
    const got = await reviewSuggestions(db, rows, '2026-12-17');
    expect(got[byName.get('BLUE BOTTLE 14')!]).toBe(id('Coffee'));
    expect(got[byName.get('FIGMA INC')!]).toBe(id('Subscriptions'));
    expect(got[byName.get('SOME DINER')!]).toBe(id('Restaurants'));
    // Money in isn't suggested a spending category.
    expect(got[byName.get('SOME DINER REFUND')!]).toBeUndefined();
    expect(got[byName.get('UNKNOWN THING')!]).toBeUndefined();
    expect(await reviewSuggestions(db, [], '2026-12-17')).toEqual({});
  });
});
