import { describe, expect, it } from 'vitest';
import { rowAction } from '@/components/row-action';
import { accountActionLabels } from './account-actions';

describe('accountActionLabels', () => {
  it('keeps the screen-reader names and says Hide or Show by state', () => {
    expect(accountActionLabels('Everyday Checking', false)).toEqual({
      nickname: { text: 'Nickname', aria: 'Set a nickname for Everyday Checking', title: 'Give this account a nickname' },
      visibility: { text: 'Hide', aria: 'Hide Everyday Checking', title: 'Hide this account and leave it out of totals' },
    });
    expect(accountActionLabels('Everyday Checking', true).visibility).toEqual({ text: 'Show', aria: 'Show Everyday Checking', title: 'Count this account again' });
  });

  it('puts each visible word in its accessible name', () => {
    for (const hidden of [false, true]) {
      for (const l of Object.values(accountActionLabels('Card', hidden))) expect(l.aria.toLowerCase()).toContain(l.text.toLowerCase());
    }
  });
});

describe('rowAction', () => {
  it('is at least 44×44 and shows its word', () => {
    expect(rowAction).toContain('min-h-11');
    expect(rowAction).toContain('min-w-11');
    expect(rowAction).not.toMatch(/\bsr-only\b|\bhidden\b/);
  });
});
