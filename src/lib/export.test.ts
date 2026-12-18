import { describe, expect, it } from 'vitest';
import { backupJson, centsToDollars, csvCell, exportAccountName, exportFileName, transactionsCsv, type ExportData } from './export';

const account = {
  id: 1,
  name: 'Freedom Unlimited',
  nickname: null,
  officialName: null,
  mask: '1234',
  type: 'credit_card',
  subtype: null,
  institutionName: 'Chase',
  balanceCents: -12_345,
  availableCents: null,
  limitCents: null,
  hidden: false,
  connected: true,
};
const txn = (over: Partial<ExportData['transactions'][number]>) => ({
  id: 1,
  accountId: 1,
  date: '2026-12-01',
  amountCents: -4_250,
  name: 'COFFEE',
  merchant: 'Blue Bottle',
  categoryId: 2,
  notes: null,
  pending: false,
  excluded: false,
  recurring: false,
  fixedCost: false,
  source: 'plaid',
  ...over,
});
const data: ExportData = {
  accounts: [account],
  categories: [
    { id: 1, name: 'Elm St', kind: 'group', area: 'rental', emoji: '🏠', parentId: null },
    { id: 2, name: 'Repairs', kind: 'expense', area: 'rental', emoji: '🔧', parentId: 1 },
  ],
  rules: [],
  incomeSources: [],
  transactions: [txn({}), txn({ id: 2, date: '2026-12-05', amountCents: 10_005, name: 'Refund, "partial"', merchant: null, categoryId: null, source: 'manual', pending: true, notes: '=SUM(A1)' })],
  mortgages: [],
  forecastPlan: { years: 30 },
};

describe('export builders', () => {
  it('writes cents as dollars with integer math', () => {
    expect(centsToDollars(10_050)).toBe('100.50');
    expect(centsToDollars(-5)).toBe('-0.05');
    expect(centsToDollars(0)).toBe('0.00');
    expect(centsToDollars(123_456_789_01)).toBe('123456789.01');
  });

  it('escapes CSV cells and keeps formulas from running', () => {
    expect(csvCell('plain')).toBe('plain');
    expect(csvCell('a,b')).toBe('"a,b"');
    expect(csvCell('say "hi"')).toBe('"say ""hi"""');
    expect(csvCell('two\nlines')).toBe('"two\nlines"');
    expect(csvCell('=HYPERLINK("x")')).toBe('"\'=HYPERLINK(""x"")"');
    expect(csvCell('-5 off')).toBe("'-5 off");
    expect(csvCell(null)).toBe('');
    expect(csvCell(true)).toBe('yes');
  });

  it('names accounts with the bank and last four digits', () => {
    expect(exportAccountName(account)).toBe('Freedom Unlimited (Chase ••1234)');
    expect(exportAccountName({ ...account, nickname: 'Date night card', mask: null })).toBe('Date night card (Chase)');
    expect(exportAccountName({ ...account, institutionName: null, mask: null })).toBe('Freedom Unlimited');
  });

  it('lists every transaction, newest first', () => {
    const csv = transactionsCsv(data);
    expect(csv.startsWith('\uFEFF')).toBe(true);
    const lines = csv.slice(1).trimEnd().split('\r\n');
    expect(lines[0]).toBe('Date,Account,Description,Merchant,Category,Amount,Pending,Source,Left out of totals,Notes');
    expect(lines[1]).toBe('2026-12-05,Freedom Unlimited (Chase ••1234),"Refund, ""partial""",,,100.05,yes,Added by hand,no,\'=SUM(A1)');
    expect(lines[2]).toBe('2026-12-01,Freedom Unlimited (Chase ••1234),COFFEE,Blue Bottle,Elm St · Repairs,-42.50,no,Bank,no,');
  });

  it('never copies secret fields into the backup, even if a row carries them', () => {
    const leaky = {
      ...data,
      accounts: [{ ...account, accessToken: 'access-sandbox-SECRET', plaidItemId: 9, cursor: 'CURSOR' }],
      transactions: [{ ...txn({}), plaidTransactionId: 'ptx', importId: 'imp', createdBy: 'user-1' }],
    } as unknown as ExportData;
    const json = backupJson(leaky, { appName: 'Tally', exportedAt: '2026-12-17T00:00:00.000Z' });
    expect(json).not.toMatch(/SECRET|CURSOR|access_?token|cursor|plaidItemId|plaidTransactionId|importId|createdBy/i);
    const parsed = JSON.parse(json);
    expect(parsed.accounts[0]).toMatchObject({ name: 'Freedom Unlimited', balanceCents: -12_345, connected: true });
    expect(parsed.forecastPlan).toEqual({ years: 30 });
  });

  it('repeats hand-entered rows as manualEntries', () => {
    const parsed = JSON.parse(backupJson(data, { appName: 'Tally', exportedAt: 'x' }));
    expect(parsed.transactions).toHaveLength(2);
    expect(parsed.manualEntries.map((t: { id: number }) => t.id)).toEqual([2]);
  });

  it('makes a safe file name', () => {
    expect(exportFileName('Our Money!', 'transactions', '2026-12-17', 'csv')).toBe('our-money-transactions-2026-12-17.csv');
    expect(exportFileName('💰', 'backup', '2026-12-17', 'json')).toBe('tally-backup-2026-12-17.json');
  });
});
