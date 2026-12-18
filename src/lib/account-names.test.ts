import { describe, expect, it } from 'vitest';
import { accountDisplayName, accountNameParts, deadAccounts, duplicateGroupOf, duplicateGroups, pickerLabels, probableDuplicates } from './account-names';

const cards = [
  { id: 1, name: 'CREDIT CARD', institutionName: 'Chase', mask: '1234', type: 'credit_card' },
  { id: 2, name: 'CREDIT CARD', institutionName: 'Chase', mask: '9876', type: 'credit_card' },
  { id: 3, name: 'CREDIT CARD', institutionName: 'Capital One', mask: '1234', type: 'credit_card' },
  { id: 4, name: 'CREDIT CARD', institutionName: 'Chase', mask: '1234', type: 'credit_card' },
  { id: 5, name: 'Chase Checking', institutionName: 'Chase', mask: '0001', type: 'checking' },
  { id: 6, name: 'Cash', institutionName: null, mask: null, type: 'checking' },
];

describe('account names', () => {
  it('adds the bank and last 4 so three "CREDIT CARD"s read differently', () => {
    expect(accountDisplayName(cards[0]!)).toBe('CREDIT CARD · Chase ••1234');
    expect(accountDisplayName(cards[2]!)).toBe('CREDIT CARD · Capital One ••1234');
    // The bank isn't repeated when the name already has it; a hand-made account keeps its name.
    expect(accountDisplayName(cards[4]!)).toBe('Chase Checking · ••0001');
    expect(accountDisplayName(cards[5]!)).toBe('Cash');
  });

  it('splits the name from the bank and last 4, so a row can shorten only the name', () => {
    expect(accountNameParts(cards[2]!)).toEqual({ name: 'CREDIT CARD', tail: 'Capital One ••1234', bank: 'Capital One' });
    expect(accountNameParts(cards[4]!)).toEqual({ name: 'Chase Checking', tail: '••0001', bank: null });
    expect(accountNameParts(cards[5]!)).toEqual({ name: 'Cash', tail: '', bank: null });
  });

  it('flags the same bank, last 4 and type twice as a probable duplicate', () => {
    expect([...probableDuplicates(cards)].sort()).toEqual([1, 4]);
    expect(probableDuplicates([{ id: 7, name: 'A', institutionName: 'X', mask: null, type: 'loan' }, { id: 8, name: 'a ', institutionName: 'x', mask: null, type: 'loan' }])).toEqual(new Set([7, 8]));
  });

  it('drops a group once every account in it is marked "Not a duplicate", and flags it again when a new copy turns up', () => {
    expect(duplicateGroups(cards)).toEqual([[1, 4]]);
    expect(duplicateGroupOf(cards, 4)).toEqual([1, 4]);
    expect(duplicateGroupOf(cards, 2)).toBeNull();
    expect(probableDuplicates(cards, new Set([1]))).toEqual(new Set([1, 4]));
    expect(probableDuplicates(cards, new Set([1, 4]))).toEqual(new Set());
    const third = [...cards, { id: 9, name: 'CREDIT CARD', institutionName: 'Chase', mask: '1234', type: 'credit_card' }];
    expect(probableDuplicates(third, new Set([1, 4]))).toEqual(new Set([1, 4, 9]));
  });

  it('numbers picker labels that would still read the same', () => {
    const labels = pickerLabels(cards);
    expect(labels.get(1)).toBe('CREDIT CARD · Chase ••1234');
    expect(labels.get(4)).toBe('CREDIT CARD · Chase ••1234 (2)');
    expect(new Set(labels.values()).size).toBe(cards.length);
  });

  it('suggests zero-balance accounts with no recent transactions as dead', () => {
    const accounts = [
      { id: 1, balanceCents: 0, hidden: false },
      { id: 2, balanceCents: 0, hidden: false },
      { id: 3, balanceCents: 500, hidden: false },
      { id: 4, balanceCents: 0, hidden: true },
      { id: 5, balanceCents: 0, hidden: false },
    ];
    const last = new Map([[1, '2026-12-01'], [2, '2026-08-01'], [3, '2025-01-01']]);
    expect(deadAccounts(accounts, last, '2026-12-17').map((a) => a.id)).toEqual([2, 5]);
  });
});
