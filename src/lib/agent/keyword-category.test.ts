import { describe, expect, it } from 'vitest';
import { categoryNamed, keywordVsCategory, type MatchRow } from './keyword-category';

const r = (id: number, name: string, amountCents: number, category: string): MatchRow => ({ id, name, amountCents, category });

describe('a search that names a category (polish 2026-12-18 A4)', () => {
  it('says both totals, the difference and the merchants that make it, to the cent', () => {
    const keyword = [r(1, 'Blue Bottle Coffee', -500, 'Coffee'), r(2, 'Coffee beans', -2000, 'Groceries'), r(3, 'Blue Bottle Coffee', -450, 'Coffee')];
    const category = [r(1, 'Blue Bottle Coffee', -500, 'Coffee'), r(3, 'Blue Bottle Coffee', -450, 'Coffee'), r(4, 'Starbucks', -650, 'Coffee')];
    const x = keywordVsCategory('coffee', 'Coffee', keyword, category);
    expect(x).toMatchObject({ keywordCents: -2950, categoryCents: -1600, differenceCents: -1350, splitRestCents: 0 });
    expect(x.elsewhere).toEqual([{ name: 'Coffee beans', category: 'Groceries', cents: -2000, count: 1 }]);
    expect(x.notNamed).toEqual([{ name: 'Starbucks', category: 'Coffee', cents: -650, count: 1 }]);
    // Exact: difference = elsewhere − not named + split rest.
    expect(x.differenceCents).toBe(-2000 - -650 + 0);
    expect(x.sentence).toBe(
      'Transactions with “coffee” in the name: $29.50 out (3). The Coffee category, as Cash flow counts it: $16.00 out (3). ' +
        'The $13.50 difference: “coffee” in the name but not in Coffee: Coffee beans $20.00 out (Groceries); in Coffee without “coffee” in the name: Starbucks $6.50 out.',
    );
  });

  it('counts the rest of a receipt split across categories', () => {
    const x = keywordVsCategory('coffee', 'Coffee', [r(1, 'Coffee shop', -3000, 'Coffee')], [r(1, 'Coffee shop', -1000, 'Coffee')]);
    expect(x).toMatchObject({ differenceCents: -2000, splitRestCents: -2000, elsewhere: [], notNamed: [] });
    expect(x.sentence).toMatch(/the rest of receipts split across categories: \$20\.00 out\.$/);
  });

  it('says when the two are the same transactions', () => {
    const rows = [r(1, 'Blue Bottle Coffee', -500, 'Coffee')];
    expect(keywordVsCategory('coffee', 'Coffee', rows, rows).sentence).toMatch(/They are the same transactions\.$/);
  });

  it('finds the category a search names, exactly', () => {
    const cats = [
      { id: 1, name: 'Coffee', kind: 'expense' },
      { id: 2, name: 'Groceries', kind: 'expense' },
      { id: 3, name: 'Property 1', kind: 'group' },
      { id: 4, name: 'Paycheck', kind: 'income' },
    ];
    expect(categoryNamed('coffee', cats)?.id).toBe(1);
    expect(categoryNamed(' Coffees ', cats)?.id).toBe(1);
    expect(categoryNamed('grocery', cats)?.id).toBeUndefined();
    expect(categoryNamed('groceries', cats)?.id).toBe(2);
    expect(categoryNamed('property 1', cats)).toBeUndefined();
    expect(categoryNamed('blue bottle', cats)).toBeUndefined();
  });
});
