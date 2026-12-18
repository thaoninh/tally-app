import { describe, expect, it } from 'vitest';
import { filterRules, ruleTextProblem } from './rules';

const rules = [
  { id: 1, match: 'Starbucks', categoryName: 'Coffee', accountName: null },
  { id: 2, match: 'Zelle from Jane', categoryName: 'Maple St · Rent', accountName: 'Checking' },
  { id: 3, match: 'Whole Foods', categoryName: 'Groceries', accountName: null },
];

describe('finding rules (QA 2026-12-17 #16)', () => {
  it('matches the text, the category or the account, any case, every word', () => {
    expect(filterRules(rules, '').map((r) => r.id)).toEqual([1, 2, 3]);
    expect(filterRules(rules, '  ').map((r) => r.id)).toEqual([1, 2, 3]);
    expect(filterRules(rules, 'star').map((r) => r.id)).toEqual([1]);
    expect(filterRules(rules, 'RENT').map((r) => r.id)).toEqual([2]);
    expect(filterRules(rules, 'checking').map((r) => r.id)).toEqual([2]);
    expect(filterRules(rules, 'foods groceries').map((r) => r.id)).toEqual([3]);
    expect(filterRules(rules, 'foods coffee')).toEqual([]);
  });

  it('checks the text a rule looks for', () => {
    expect(ruleTextProblem('a')).toMatch(/two letters/);
    expect(ruleTextProblem(' ab ')).toBeNull();
    expect(ruleTextProblem('x'.repeat(101))).toMatch(/100/);
  });
});
