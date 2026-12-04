import { describe, expect, it } from 'vitest';
import { CARD_PRODUCTS } from './card-catalog';
import { cardProductSchema, fromData, keyFrom, patternOf, productChanges, toData, type CardProductData } from './card-product-data';

const reserve = () => toData(CARD_PRODUCTS.find((p) => p.key === 'sapphire_reserve')!);

describe('card data', () => {
  it('turns every card Tally ships with into data that passes the checks, and back', () => {
    for (const p of CARD_PRODUCTS) {
      const data = toData(p);
      expect(cardProductSchema.safeParse(data).success, p.key).toBe(true);
      const back = fromData(JSON.parse(JSON.stringify(data)) as CardProductData);
      expect(toData(back)).toEqual(data);
      expect(back.nameMatch.test(p.name)).toBe(p.nameMatch.test(p.name));
      expect(back.benefits.find((b) => b.match)?.match?.flags).toBe('i');
    }
    // A monthly credit keeps the charges it's tracked by (bug #31).
    const dd = fromData(reserve()).benefits.find((b) => b.key === 'doordash')!;
    expect(dd.monthlyUse?.test('DD *DOORDASH TACOS')).toBe(true);
    expect(dd.monthlyUse?.test('Uber Eats')).toBe(false);
    const changed = reserve();
    changed.benefits = changed.benefits.map((b) => (b.key === 'doordash' ? { ...b, monthlyUse: 'doordash|caviar' } : b));
    expect(productChanges(reserve(), changed).map((c) => c.label)).toEqual(['Up to $35/month DoorDash promos: used each month when the card has a charge for']);
  });

  it('refuses values no real card has, bad patterns and repeated keys', () => {
    const ok = reserve();
    expect(cardProductSchema.safeParse({ ...ok, annualFeeCents: 9_000_000 }).success).toBe(false);
    expect(cardProductSchema.safeParse({ ...ok, annualFeeCents: 79.5 }).success).toBe(false);
    expect(cardProductSchema.safeParse({ ...ok, nameMatch: '(unclosed' }).success).toBe(false);
    expect(cardProductSchema.safeParse({ ...ok, benefits: [ok.benefits[0], ok.benefits[0]] }).success).toBe(false);
    expect(cardProductSchema.safeParse({ ...ok, benefits: [{ ...ok.benefits[0]!, until: '12/31/2027' }] }).success).toBe(false);
  });

  it('never lets a stored pattern that no longer reads break the page', () => {
    expect(patternOf('(bad')!.test('anything')).toBe(false);
    expect(patternOf(undefined)).toBeUndefined();
    expect(keyFrom('Chase Freedom Unlimited®')).toBe('chase_freedom_unlimited');
  });

  it('says what changed between two versions in words', () => {
    const before = reserve();
    expect(productChanges(before, { ...before, checkedOn: '2027-01-01', sources: [] })).toEqual([]);
    const after: CardProductData = {
      ...before,
      annualFeeCents: 89_500,
      benefits: [
        ...before.benefits.filter((b) => b.key !== 'peloton').map((b) => (b.key === 'lyft' ? { ...b, until: '2028-09-30' } : b)),
        { key: 'shops', name: '$250 The Shops credit', yearlyCents: 25_000, resets: 'Each year', how: 'Shop at The Shops at Chase.' },
      ],
      changes: [{ key: 'fee_2027', on: '2027-06-01', what: 'The fee rises to $995.', watchOut: 'Decide before then.' }],
    };
    expect(productChanges(before, after)).toEqual([
      { label: 'Annual fee', before: '$795', after: '$895' },
      { label: '$10/month Lyft credit: ends', before: '2027-09-30', after: '2028-09-30' },
      { label: 'New benefit: $250 The Shops credit', before: null, after: '$250 a year · Each year' },
      { label: 'Removed benefit: $10/month Peloton credit', before: '$120 a year', after: null },
      { label: 'Announced change on 2027-06-01', before: null, after: 'The fee rises to $995.' },
    ]);
    expect(productChanges(null, before)[0]).toMatchObject({ label: 'New card', after: expect.stringContaining('$795 fee') });
  });
});
