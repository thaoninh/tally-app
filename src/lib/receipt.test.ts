import { describe, expect, it } from 'vitest';
import { countedParts, guessCategoryByWords, itemKey, matchScore, parseReceiptText, rankMatches, receiptDate, splitByCategory } from './receipt';

const TARGET = `TARGET
Store T-1234
123 Main St, Springfield
11/18/2026 14:32
SHIRT CREW NECK        012345678  12.00 T
BANANAS                            1.29 N
ORG MILK 1 GAL                     5.49 N
TARGET CIRCLE 10% OFF             1.20-
SUBTOTAL                          17.58
T = CA TAX 8.25% on 10.80          0.89
TOTAL                             18.47
VISA CHARGE                       18.47
CHANGE DUE                         0.00`;

describe('reading receipt text', () => {
  it('finds the store, date, items, discount, tax and total', () => {
    const r = parseReceiptText(TARGET, '2026-11-20');
    expect(r.merchant).toBe('TARGET');
    expect(r.date).toBe('2026-11-18');
    expect(r.items).toEqual([
      { description: 'SHIRT CREW NECK', amountCents: 1200 },
      { description: 'BANANAS', amountCents: 129 },
      { description: 'ORG MILK 1 GAL', amountCents: 549 },
      { description: 'TARGET CIRCLE 10% OFF', amountCents: -120 },
    ]);
    expect(r).toMatchObject({ subtotalCents: 1758, taxCents: 89, totalCents: 1847 });
  });

  it('works out the total when the photo cut it off, and reads comma decimals from OCR', () => {
    const r = parseReceiptText('Corner Market\nAPPLES 3,10\nBREAD 4.00\nTAX 0.50', '2026-11-20');
    expect(r.items.map((i) => i.amountCents)).toEqual([310, 400]);
    expect(r.totalCents).toBe(760);
  });

  it('marks a coupon as money off and ignores lines without a price', () => {
    const r = parseReceiptText('SHOP\nThank you!\nSOAP 3.00\nCOUPON 1.00\nTOTAL 2.00', '2026-11-20');
    expect(r.items).toEqual([
      { description: 'SOAP', amountCents: 300 },
      { description: 'COUPON', amountCents: -100 },
    ]);
  });

  it('reads dates, but never one in the future or impossible', () => {
    expect(receiptDate('2026-11-02', '2026-11-20')).toBe('2026-11-02');
    expect(receiptDate('Date 11/05/26', '2026-11-20')).toBe('2026-11-05');
    expect(receiptDate('02/31/2026 then 11/01/2026', '2026-11-20')).toBe('2026-11-01');
    expect(receiptDate('12/25/2026', '2026-11-20')).toBeNull();
  });
});

describe('matching a receipt to a transaction', () => {
  const receipt = { totalCents: 1847, date: '2026-11-18', merchant: 'TARGET' };
  const txn = (id: number, amountCents: number, date: string, name: string) => ({ id, amountCents, date, name, merchant: null });

  it('prefers the exact amount, a close date and the same store', () => {
    const ranked = rankMatches(receipt, [
      txn(1, -1847, '2026-11-25', 'WALMART'),
      txn(2, -1847, '2026-11-19', 'TARGET T-1234'),
      txn(3, 1847, '2026-11-19', 'TARGET REFUND'),
      txn(4, -5000, '2026-11-18', 'TARGET'),
    ]);
    expect(ranked.map((r) => r.id)).toEqual([2, 1]);
  });

  it('accepts a tip added after (up to 30%) but not a different purchase or date', () => {
    const lunch = { totalCents: 4000, date: '2026-11-10', merchant: 'Noodle Bar' };
    expect(matchScore(lunch, txn(1, -4800, '2026-11-11', 'NOODLE BAR'))).not.toBeNull();
    expect(matchScore(lunch, txn(1, -5300, '2026-11-11', 'NOODLE BAR'))).toBeNull();
    expect(matchScore(lunch, txn(1, -3900, '2026-11-11', 'NOODLE BAR'))).toBeNull();
    expect(matchScore(lunch, txn(1, -4000, '2026-11-25', 'NOODLE BAR'))).toBeNull();
    expect(matchScore(lunch, txn(1, -4000, '2026-11-07', 'NOODLE BAR'))).toBeNull();
  });
});

describe('splitting a transaction by category', () => {
  const GROCERIES = 1;
  const SHOPPING = 2;

  it('spreads tax and discounts in proportion and adds up to the charge exactly', () => {
    const items = [
      { amountCents: 1200, categoryId: SHOPPING },
      { amountCents: 129, categoryId: GROCERIES },
      { amountCents: 549, categoryId: GROCERIES },
      { amountCents: -120, categoryId: SHOPPING },
    ];
    const splits = splitByCategory(-1847, items, null);
    expect(splits.reduce((s, p) => s + p.amountCents, 0)).toBe(-1847);
    // Shopping 1080 and groceries 678 of 1758: 1847 × 1080/1758 = 1134.7
    expect(splits).toEqual([
      { categoryId: SHOPPING, amountCents: -1135 },
      { categoryId: GROCERIES, amountCents: -712 },
    ]);
  });

  it('files items with no category under the fallback, and handles a category of only discounts', () => {
    expect(splitByCategory(-1000, [{ amountCents: 500, categoryId: null }, { amountCents: 500, categoryId: 3 }], 9)).toEqual([
      { categoryId: 9, amountCents: -500 },
      { categoryId: 3, amountCents: -500 },
    ]);
    const odd = splitByCategory(-1001, [{ amountCents: 700, categoryId: 1 }, { amountCents: 333, categoryId: 2 }, { amountCents: -33, categoryId: 3 }], null);
    expect(odd.reduce((s, p) => s + p.amountCents, 0)).toBe(-1001);
  });

  it('refuses items that add up to nothing', () => {
    expect(() => splitByCategory(-100, [{ amountCents: 0, categoryId: 1 }], null)).toThrow();
  });

  it('counts the parts, and anything they no longer cover under the transaction\'s category', () => {
    expect(countedParts({ amountCents: -1000, categoryId: 5 }, [])).toEqual([{ splitId: null, categoryId: 5, amountCents: -1000 }]);
    expect(
      countedParts({ amountCents: -1200, categoryId: 5 }, [
        { id: 1, categoryId: 1, amountCents: -600 },
        { id: 2, categoryId: 2, amountCents: -400 },
      ]),
    ).toEqual([
      { splitId: 1, categoryId: 1, amountCents: -600 },
      { splitId: 2, categoryId: 2, amountCents: -400 },
      { splitId: null, categoryId: 5, amountCents: -200 },
    ]);
  });
});

describe('guessing an item category', () => {
  const cats = [
    { id: 1, name: 'Groceries', kind: 'expense' },
    { id: 2, name: 'Shopping', kind: 'expense' },
    { id: 3, name: 'Health', kind: 'expense' },
  ];
  it('uses the words on the line', () => {
    expect(guessCategoryByWords('ORG BANANAS', cats)).toBe(1);
    expect(guessCategoryByWords('KIDS T SHIRT', cats)).toBe(2);
    expect(guessCategoryByWords('VITAMIN D3', cats)).toBe(3);
    expect(guessCategoryByWords('ITEM 4471', cats)).toBeNull();
    expect(itemKey('Org. Bananas 2.5 lb')).toBe('org bananas lb');
  });
});
