import { describe, expect, it } from 'vitest';
import { accounts, transactions } from '@/db/schema';
import { lastTransactionDates } from './account-activity';
import { testDb } from './test-db';

describe('last transaction per account', () => {
  it('finds each account’s latest date and leaves out accounts with none', async () => {
    const db = await testDb();
    const [a, b] = await db.insert(accounts).values([{ name: 'A', type: 'checking' }, { name: 'B', type: 'credit_card' }]).returning({ id: accounts.id });
    await db.insert(transactions).values([
      { accountId: a!.id, date: '2026-08-01', amountCents: -100, name: 'x' },
      { accountId: a!.id, date: '2026-09-15', amountCents: -100, name: 'y' },
    ]);
    const last = await lastTransactionDates(db);
    expect(last.get(a!.id)).toBe('2026-09-15');
    expect(last.has(b!.id)).toBe(false);
  });
});
