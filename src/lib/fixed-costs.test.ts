import { describe, expect, it } from 'vitest';
import { housingCategoryIds, isFixedCost } from './fixed-costs';

const cats = [
  { id: 1, name: 'Mortgage & rent', kind: 'expense', parentId: null },
  { id: 2, name: 'Groceries', kind: 'expense', parentId: null },
  { id: 3, name: 'Alkaid Ct', kind: 'group', parentId: null },
  { id: 4, name: 'Mortgage', kind: 'expense', parentId: 3 },
  { id: 5, name: 'Repairs', kind: 'expense', parentId: 3 },
  { id: 6, name: 'Rent', kind: 'income', parentId: 3 },
  { id: 7, name: 'Rent', kind: 'expense', parentId: null },
  { id: 8, name: 'Rental car', kind: 'expense', parentId: null },
];

describe('fixed costs: one definition', () => {
  const housing = housingCategoryIds(cats);

  it('treats the home and each property’s mortgage (and rent) as housing, nothing else', () => {
    expect([...housing].sort()).toEqual([1, 4, 7]);
  });

  it('counts a mortgage payment as fixed whether or not it was marked, and whether the bank or Tally recorded it', () => {
    // The bank's own Alkaid Ct payment, never marked: fixed.
    expect(isFixedCost({ kind: 'expense', fixedCost: false, categoryId: 4 }, housing)).toBe(true);
    // Tally's estimate from the Mortgages tab: fixed.
    expect(isFixedCost({ kind: 'expense', fixedCost: false, categoryId: 4, fromMortgage: 'Alkaid Ct' }, housing)).toBe(true);
    // The home mortgage: fixed.
    expect(isFixedCost({ kind: 'expense', fixedCost: false, categoryId: 1 }, housing)).toBe(true);
  });

  it('counts other costs only when marked, and never income', () => {
    expect(isFixedCost({ kind: 'expense', fixedCost: false, categoryId: 2 }, housing)).toBe(false);
    expect(isFixedCost({ kind: 'expense', fixedCost: true, categoryId: 2 }, housing)).toBe(true);
    expect(isFixedCost({ kind: 'expense', fixedCost: false, categoryId: null }, housing)).toBe(false);
    expect(isFixedCost({ kind: 'income', fixedCost: true, categoryId: 6 }, housing)).toBe(false);
  });
});
