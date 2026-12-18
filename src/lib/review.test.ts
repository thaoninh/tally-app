import { describe, expect, it } from 'vitest';
import { chipLabels, fitsSign, skippedNote, suggestFromHistory } from './review';

describe('picking a category (QA 2026-12-17 #25)', () => {
  it('offers income for money in and spending for money out, transfers both ways', () => {
    expect(fitsSign('income', 500)).toBe(true);
    expect(fitsSign('expense', 500)).toBe(false);
    expect(fitsSign('expense', -500)).toBe(true);
    expect(fitsSign('income', -500)).toBe(false);
    expect(fitsSign('transfer', 500)).toBe(true);
    expect(fitsSign('transfer', -500)).toBe(true);
    expect(fitsSign('group', 500)).toBe(false);
  });

  it('adds the property to a name used more than once, like Rent under each property', () => {
    const labels = chipLabels([
      { id: 1, name: 'Maple St', kind: 'group', parentId: null },
      { id: 2, name: 'Rent', kind: 'income', parentId: 1 },
      { id: 3, name: 'Oak Ave', kind: 'group', parentId: null },
      { id: 4, name: 'Rent', kind: 'income', parentId: 3 },
      { id: 5, name: 'Repairs', kind: 'expense', parentId: 3 },
      { id: 6, name: 'Groceries', kind: 'expense', parentId: null },
    ]);
    expect(labels.get(2)).toBe('Rent · Maple St');
    expect(labels.get(4)).toBe('Rent · Oak Ave');
    expect(labels.get(5)).toBe('Repairs');
    expect(labels.get(6)).toBe('Groceries');
    expect(labels.has(1)).toBe(false);
    expect(new Set(labels.values()).size).toBe(labels.size);
  });

  it('suggests the category used most for the same merchant, the same way', () => {
    const kinds = new Map<number, 'income' | 'expense' | 'transfer' | 'group'>([
      [10, 'expense'],
      [11, 'expense'],
      [12, 'income'],
    ]);
    const history = [
      { merchant: 'Starbucks', name: 'STARBUCKS 123', amountCents: -500, categoryId: 11 },
      { merchant: 'Starbucks', name: 'STARBUCKS 456', amountCents: -450, categoryId: 10 },
      { merchant: 'Starbucks', name: 'STARBUCKS 789', amountCents: -650, categoryId: 10 },
      { merchant: 'Starbucks', name: 'STARBUCKS REFUND', amountCents: 500, categoryId: 12 },
      { merchant: 'Target', name: 'TARGET', amountCents: -900, categoryId: 11 },
    ];
    expect(suggestFromHistory({ merchant: 'Starbucks', name: 'STARBUCKS 999', amountCents: -400 }, history, kinds)).toBe(10);
    expect(suggestFromHistory({ merchant: null, name: 'Starbucks #42', amountCents: 300 }, history, kinds)).toBe(12);
    expect(suggestFromHistory({ merchant: 'Costco', name: 'COSTCO', amountCents: -300 }, history, kinds)).toBeNull();
    // A tie goes to the most recent.
    expect(suggestFromHistory({ merchant: 'Starbucks', name: 'x', amountCents: -1 }, history.slice(0, 2), kinds)).toBe(11);
    // A category that no longer exists isn't suggested.
    expect(suggestFromHistory({ merchant: 'Target', name: 'TARGET', amountCents: -1 }, history, new Map())).toBeNull();
  });

  it('says skipped transactions are still waiting instead of "All caught up"', () => {
    expect(skippedNote(0)).toEqual({ title: 'All caught up', body: 'Every transaction has a category.' });
    expect(skippedNote(1)).toEqual({ title: 'Nothing else to review right now', body: '1 skipped transaction is still waiting for a category.' });
    expect(skippedNote(3).body).toBe('3 skipped transactions are still waiting for a category.');
  });
});
