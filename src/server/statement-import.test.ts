import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { accounts, balanceHistory, categories, loanDetails, plaidItems, rules, statementImports, transactions } from '@/db/schema';
import { readStatement } from '@/lib/statement-import';
import { addManualAccount, applyStatementImport, extractStatement, listStatementImports, planStatementImport, statementAccounts, statementImportById, undoStatementImport } from './statement-import';
import { pdfWithLines } from './test-pdf';
import { testDb } from './test-db';

const NOV = readStatement(['Date,Description,Amount', '11/03/2026,COSTCO WHOLESALE,120.50', '11/04/2026,STARBUCKS,5.25', '11/05/2026,AUTOPAY PAYMENT - THANK YOU,-500.00'].join('\n'));
// Overlaps November by one row and adds one.
const LATER = readStatement(['Date,Description,Amount', '11/05/2026,AUTOPAY PAYMENT - THANK YOU,-500.00', '11/20/2026,SHELL OIL,40.00'].join('\n'));

async function setup() {
  const db = await testDb();
  const amex = await addManualAccount(db, { name: 'Platinum Card', institutionName: 'American Express', mask: '41002', type: 'credit_card' });
  return { db, amex };
}

describe('importing a statement', () => {
  it('lists only accounts Plaid does not connect', async () => {
    const { db, amex } = await setup();
    const [item] = await db.insert(plaidItems).values({ itemId: 'i', accessToken: 'x', institutionName: 'Chase', kind: 'banking' }).returning({ id: plaidItems.id });
    await db.insert(accounts).values({ plaidItemId: item!.id, plaidAccountId: 'p', name: 'Checking', type: 'checking' });
    const [mortgage] = await db.insert(accounts).values({ name: 'Home loan', type: 'loan' }).returning({ id: accounts.id });
    await db.insert(loanDetails).values({ accountId: mortgage!.id, ratePercent: 6, paymentCents: 100000, statementBalanceCents: 1, statementDate: '2026-11-01' });
    expect((await statementAccounts(db)).map((a) => a.id)).toEqual([amex]);
    await expect(addManualAccount(db, { name: 'platinum card', institutionName: null, mask: '1002', type: 'credit_card' })).rejects.toThrow(/already/);
  });

  it('previews, adds with the right signs and rules, and never adds a row twice', async () => {
    const { db, amex } = await setup();
    const [cat] = await db.select({ id: categories.id }).from(categories).limit(1);
    await db.insert(rules).values({ match: 'costco', categoryId: cat!.id, accountId: null });

    const plan = await planStatementImport(db, amex, NOV);
    expect(plan).toMatchObject({ rows: 3, add: 3, chargesPositive: true, chargesCents: 12575, creditsCents: 50000, matched: 0, alreadyLoaded: 0 });
    expect(await db.select().from(transactions)).toHaveLength(0);

    const result = await applyStatementImport(db, amex, NOV, { balanceCents: 1234, fileName: 'nov.csv' });
    expect(result.inserted).toBe(3);
    const rows = await db.select().from(transactions).where(eq(transactions.accountId, amex));
    expect(rows.map((r) => [r.date, r.amountCents, r.source]).sort()).toEqual([
      ['2026-11-03', -12050, 'statement'],
      ['2026-11-04', -525, 'statement'],
      ['2026-11-05', 50000, 'statement'],
    ]);
    expect(rows.find((r) => r.name === 'COSTCO WHOLESALE')).toMatchObject({ categoryId: cat!.id, categorizedBy: 'rule' });
    // A card balance you owe is stored negative, with history for net worth.
    const [acct] = await db.select().from(accounts).where(eq(accounts.id, amex));
    expect(acct!.balanceCents).toBe(-1234);
    expect(await db.select().from(balanceHistory).where(eq(balanceHistory.accountId, amex))).toHaveLength(1);

    expect(await planStatementImport(db, amex, NOV)).toMatchObject({ add: 0, alreadyLoaded: 3 });
    expect((await applyStatementImport(db, amex, LATER)).inserted).toBe(1);
    expect(await db.select().from(transactions)).toHaveLength(4);

    // Each import keeps what was read from its file, as JSON.
    const saved = await listStatementImports(db);
    expect(saved.map((i) => [i.format, i.added, i.periodFrom, i.periodTo])).toEqual([
      ['csv', 1, '2026-11-05', '2026-11-20'],
      ['csv', 3, '2026-11-03', '2026-11-05'],
    ]);
    const full = await statementImportById(db, saved[1]!.id);
    expect(full).toMatchObject({ fileName: 'nov.csv', data: { format: 'csv', chargesPositive: true } });
    expect((full!.data as { rows: unknown[] }).rows).toHaveLength(3);

    expect(await undoStatementImport(db, amex)).toBe(4);
    expect(await db.select().from(transactions)).toHaveLength(0);
    expect(await db.select().from(statementImports)).toHaveLength(0);
  });

  it('skips rows already in Tally another way, such as from a report', async () => {
    const { db, amex } = await setup();
    await db.insert(transactions).values({ accountId: amex, date: '2026-11-02', amountCents: -12050, name: 'Costco', source: 'report', importId: 'r1' });
    expect(await planStatementImport(db, amex, NOV)).toMatchObject({ matched: 1, add: 2 });
  });

  it('lets you flip the sign and refuses connected accounts', async () => {
    const { db, amex } = await setup();
    expect((await planStatementImport(db, amex, NOV, { chargesPositive: false })).chargesCents).toBe(50000);
    const [item] = await db.insert(plaidItems).values({ itemId: 'i', accessToken: 'x', institutionName: 'Chase', kind: 'banking' }).returning({ id: plaidItems.id });
    const [chase] = await db.insert(accounts).values({ plaidItemId: item!.id, plaidAccountId: 'p', name: 'Checking', type: 'checking' }).returning({ id: accounts.id });
    await expect(planStatementImport(db, chase!.id, NOV)).rejects.toThrow(/not connected through Plaid/);
  });

  it('reads a PDF statement once, in memory, and imports it', async () => {
    const { db, amex } = await setup();
    const pdf = pdfWithLines([
      'Platinum Card Closing Date 11/03/26',
      'New Balance $1,154.32',
      'Payments and Credits',
      '10/28/26* AUTOPAY PAYMENT RECEIVED - THANK YOU -$500.00',
      '10/30/26 AMAZON RETURN 19.99',
      'New Charges',
      '10/05/26 COSTCO WHOLESALE #123 $120.50',
      '10/06/26 STARBUCKS 5.25',
      'Total New Charges $125.75',
    ]);
    const statement = await extractStatement('2026-11-03.pdf', pdf, '2026-11-20');
    expect(statement).toMatchObject({ format: 'pdf', balanceCents: -115432, chargesPositive: true });
    const plan = await planStatementImport(db, amex, statement);
    expect(plan).toMatchObject({ rows: 4, add: 4, chargesCents: 12575, creditsCents: 51999 });
    const result = await applyStatementImport(db, amex, statement, { fileName: '2026-11-03.pdf' });
    expect(result).toMatchObject({ inserted: 4, balanceCents: -115432 });
    const [saved] = await listStatementImports(db);
    expect(saved).toMatchObject({ format: 'pdf', fileName: '2026-11-03.pdf', added: 4 });
  });

  it('explains PDFs with no text', async () => {
    await expect(extractStatement('scan.pdf', pdfWithLines([]))).rejects.toThrow(/No transactions found/);
    await expect(extractStatement('bad.pdf', new TextEncoder().encode('%PDF-1.4 nonsense'))).rejects.toThrow(/couldn't be read/);
  });
});
