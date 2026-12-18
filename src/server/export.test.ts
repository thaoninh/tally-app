import { describe, expect, it } from 'vitest';
import { accounts, appConfig, incomeSources, loanDetails, plaidItems, rules, transactions } from '@/db/schema';
import { backupJson, transactionsCsv } from '@/lib/export';
import { loadExport } from './export';
import { savePlan } from './forecast';
import { DEFAULT_PLAN } from '@/lib/forecast';
import { testDb } from './test-db';

describe('loadExport', () => {
  it('reads the household data and leaves bank keys out of both files', async () => {
    const db = await testDb();
    const [item] = await db
      .insert(plaidItems)
      .values({ itemId: 'item-SECRET-ID', accessToken: 'enc:SECRET-ACCESS-TOKEN', cursor: 'SECRET-CURSOR', institutionName: 'Chase', kind: 'banking' })
      .returning({ id: plaidItems.id });
    const [card] = await db
      .insert(accounts)
      .values({ name: 'Freedom', type: 'credit_card', mask: '9876', institutionName: 'Chase', plaidItemId: item!.id, plaidAccountId: 'SECRET-PLAID-ACCOUNT', balanceCents: -5_000 })
      .returning({ id: accounts.id });
    const [home] = await db.insert(accounts).values({ name: 'Home mortgage', type: 'loan', balanceCents: -300_000_00 }).returning({ id: accounts.id });
    await db.insert(loanDetails).values({ accountId: home!.id, ratePercent: 6.125, paymentCents: 2_000_00, statementBalanceCents: -300_000_00, statementDate: '2026-12-01' });
    await db.insert(transactions).values([
      { accountId: card!.id, date: '2026-12-02', amountCents: -1_999, name: 'Groceries', plaidTransactionId: 'SECRET-PLAID-TXN' },
      { accountId: card!.id, date: '2026-12-03', amountCents: 5_000, name: 'Bonus', source: 'manual' },
    ]);
    await db.insert(incomeSources).values({ name: 'Paycheck', amountCents: 4_000_00, frequency: 'biweekly', startDate: '2026-01-02' });
    const [cat] = await db.query.categories.findMany({ limit: 1 });
    await db.insert(rules).values({ match: 'grocer', categoryId: cat!.id });
    await db.insert(appConfig).values({ key: 'PLAID_SECRET', value: 'SECRET-APP-CONFIG' }).catch(() => undefined);
    await savePlan(db, { ...DEFAULT_PLAN, currentAge: 41 }, '2026-12-17');

    const data = await loadExport(db);
    expect(data.accounts.find((a) => a.id === card!.id)).toMatchObject({ name: 'Freedom', mask: '9876', connected: true });
    expect(data.accounts.find((a) => a.id === home!.id)).toMatchObject({ connected: false });
    expect(data.mortgages).toHaveLength(1);
    expect(data.transactions).toHaveLength(2);
    expect(data.incomeSources[0]).toMatchObject({ name: 'Paycheck', amountCents: 4_000_00 });
    expect(data.rules).toHaveLength(1);
    expect(data.forecastPlan).toMatchObject({ currentAge: 41 });

    const json = backupJson(data, { appName: 'Tally', exportedAt: '2026-12-17T00:00:00.000Z' });
    const csv = transactionsCsv(data);
    for (const text of [json, csv]) {
      expect(text).not.toContain('SECRET');
      expect(text).not.toMatch(/access_?token|accessToken|cursor/i);
    }
    expect(csv).toContain('2026-12-02,Freedom (Chase ••9876),Groceries,,,-19.99,no,Bank,no,');
    expect(JSON.parse(json).manualEntries).toHaveLength(1);
  });
});
