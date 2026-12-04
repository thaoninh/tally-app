import { describe, expect, it } from 'vitest';
import type { CategoryRow } from '@/server/data';
import { categoryFilterOptions, isCategoryFilterOption, parseCategoryFilter } from './categories';

const category = (values: Partial<CategoryRow>): CategoryRow =>
  ({
    id: 1,
    name: 'Category',
    kind: 'expense',
    area: 'personal',
    emoji: '•',
    sortOrder: 0,
    parentId: null,
    ...values,
  }) as CategoryRow;

describe('transaction category filter', () => {
  it('accepts only positive whole category ids from the URL', () => {
    expect(parseCategoryFilter(undefined)).toBeUndefined();
    for (const value of ['', '0', '-3', '1.5', 'abc', ' 12', '12x']) expect(parseCategoryFilter(value)).toBeUndefined();
    expect(parseCategoryFilter('1')).toBe(1);
    expect(parseCategoryFilter('42')).toBe(42);
  });

  it('offers top-level categories and each property\'s types, labelled with their parent', () => {
    const options = categoryFilterOptions([
      category({ id: 5, name: 'Utilities', emoji: '💡', sortOrder: 5 }),
      category({ id: 2, name: 'Groceries', emoji: '🛒', sortOrder: 2 }),
      category({ id: 1, name: 'Paycheck', kind: 'income', area: 'job', emoji: '💼', sortOrder: 1 }),
      category({ id: 3, name: 'Transfer', kind: 'transfer', emoji: '🔄', sortOrder: 3 }),
      category({ id: 10, name: 'Property 1', kind: 'group', area: 'rental', emoji: '🏠', sortOrder: 100 }),
      category({ id: 12, name: 'Rent', area: 'rental', emoji: '🏘️', sortOrder: 2, parentId: 10 }),
      category({ id: 11, name: 'Utilities', area: 'rental', emoji: '💡', sortOrder: 1, parentId: 10 }),
    ]);
    expect(options.top).toEqual([
      { id: 1, label: '💼 Paycheck' },
      { id: 2, label: '🛒 Groceries' },
      { id: 3, label: '🔄 Transfer' },
      { id: 5, label: '💡 Utilities' },
    ]);
    expect(options.groups).toEqual([
      {
        id: 10,
        name: 'Property 1',
        options: [
          { id: 11, label: '💡 Property 1 · Utilities' },
          { id: 12, label: '🏘️ Property 1 · Rent' },
        ],
      },
    ]);
  });

  it('treats only offered choices as filterable, not property headings or unknown ids', () => {
    const options = categoryFilterOptions([
      category({ id: 2, name: 'Groceries' }),
      category({ id: 10, name: 'Property 1', kind: 'group', area: 'rental' }),
      category({ id: 12, name: 'Rent', area: 'rental', parentId: 10 }),
    ]);
    expect(isCategoryFilterOption(options, 2)).toBe(true);
    expect(isCategoryFilterOption(options, 12)).toBe(true);
    expect(isCategoryFilterOption(options, 10)).toBe(false);
    expect(isCategoryFilterOption(options, 99)).toBe(false);
  });
});
