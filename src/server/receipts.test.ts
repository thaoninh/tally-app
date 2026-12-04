import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { accounts, notifications, receipts, transactions, transactionSplits, user } from '@/db/schema';
import { checkReceipts } from './notify';
import { countedTransactions, flows, listCategories, listTransactions } from './data';
import { setTransactionCategory } from './mutations';
import { clearSplits, deleteReceipt, draftFromText, keepLooking, listReceipts, lookForCharges, matchReceipt, readReceiptFile, receiptMatches, saveReceipt, splitsFor } from './receipts';
import { testDb } from './test-db';

const TARGET = `TARGET
11/18/2026
KIDS SHIRT 12.00
BANANAS 1.29
ORG MILK 5.49
SUBTOTAL 18.78
TAX 0.89
TOTAL 19.67`;

async function setup() {
  const db = await testDb();
  const cats = await listCategories(db);
  const id = (name: string) => cats.find((c) => c.name === name && c.parentId === null)!.id;
  const [card] = await db.insert(accounts).values({ name: 'Visa', type: 'credit_card' }).returning({ id: accounts.id });
  const [txn] = await db
    .insert(transactions)
    .values({ accountId: card!.id, date: '2026-11-19', amountCents: -1967, name: 'TARGET 00012345', categoryId: id('Shopping') })
    .returning({ id: transactions.id });
  await db.insert(transactions).values([
    { accountId: card!.id, date: '2026-11-19', amountCents: -1967, name: 'WALGREENS' },
    { accountId: card!.id, date: '2026-10-01', amountCents: -1967, name: 'TARGET old' },
  ]);
  return { db, id, card: card!.id, txn: txn!.id };
}

describe('receipts', () => {
  it('reads the text, suggests categories and finds the charge', async () => {
    const { db, id, txn } = await setup();
    const draft = await draftFromText(db, TARGET, 'ocr', '2026-11-20');
    expect(draft).toMatchObject({ merchant: 'TARGET', date: '2026-11-18', totalCents: 1967, taxCents: 89 });
    expect(draft.items.map((i) => i.categoryId)).toEqual([id('Shopping'), id('Groceries'), id('Groceries')]);
    const matches = await receiptMatches(db, { ...draft, totalCents: draft.totalCents! }, '2026-11-20');
    expect(matches.map((m) => m.name)).toEqual(['TARGET 00012345', 'WALGREENS']);
    expect(matches[0]!.id).toBe(txn);
  });

  it('asks the browser to read a photo when Gemini is not set up, and refuses other files', async () => {
    const { db } = await setup();
    delete process.env.GEMINI_API_KEY;
    expect(await readReceiptFile(db, 'r.jpg', 'image/jpeg', new Uint8Array([1, 2, 3]))).toEqual({ needsOcr: true });
    await expect(readReceiptFile(db, 'r.txt', 'text/plain', new Uint8Array([1]))).rejects.toThrow(/photo/);
    await expect(readReceiptFile(db, 'r.jpg', 'image/jpeg', new Uint8Array())).rejects.toThrow(/empty/);
  });

  it('splits the transaction so every report counts groceries and shopping separately', async () => {
    const { db, id, txn } = await setup();
    const draft = await draftFromText(db, TARGET, 'ocr', '2026-11-20');
    const { splits } = await saveReceipt(db, { ...draft, transactionId: txn, fileName: 'target.jpg', totalCents: draft.totalCents!, items: draft.items });
    // 1200 of 1878 is shopping: 1967 × 1200/1878 = 1256.9
    expect(splits).toEqual([
      { categoryId: id('Shopping'), amountCents: -1257 },
      { categoryId: id('Groceries'), amountCents: -710 },
    ]);

    const counted = (await countedTransactions(db, '2026-11-01', '2026-11-30')).filter((r) => r.id === txn);
    expect(counted.map((r) => [r.categoryId, r.cents])).toEqual([
      [id('Shopping'), 1257],
      [id('Groceries'), 710],
    ]);
    const byCategory = (await flows(db, '2026-11-01', '2026-11-30')).filter((f) => f.categoryId === id('Groceries'));
    expect(byCategory.reduce((s, f) => s + f.cents, 0)).toBe(710);

    // The Cash flow drill-down lists the same parts and adds up to the same total.
    const personal = await listTransactions(db, { flow: { area: 'personal', kind: 'expense' }, from: '2026-11-01', to: '2026-11-30' });
    const target = personal.filter((r) => r.id === txn);
    expect(target.map((r) => [r.categoryId, r.amountCents, r.partOfCents])).toEqual([
      [id('Shopping'), -1257, -1967],
      [id('Groceries'), -710, -1967],
    ]);
    const all = await countedTransactions(db, '2026-11-01', '2026-11-30');
    expect(-personal.reduce((s, r) => s + r.amountCents, 0)).toBe(all.filter((r) => r.kind === 'expense' && r.area === 'personal').reduce((s, r) => s + r.cents, 0));

    // The plain transaction list still shows it once, marked as split.
    const listed = (await listTransactions(db, {})).filter((r) => r.id === txn);
    expect(listed).toHaveLength(1);
    expect(listed[0]).toMatchObject({ amountCents: -1967, split: true, categoryId: id('Shopping') });
    expect((await listReceipts(db))[0]).toMatchObject({ transactionId: txn, items: expect.arrayContaining([expect.objectContaining({ description: 'BANANAS' })]) });
  });

  it('counts a tip added after the receipt under the transaction\'s own category', async () => {
    const { db, id, txn } = await setup();
    const draft = await draftFromText(db, TARGET, 'ocr', '2026-11-20');
    await saveReceipt(db, { ...draft, transactionId: txn, fileName: null, totalCents: draft.totalCents!, items: draft.items });
    await db.update(transactions).set({ amountCents: -2267 }).where(eq(transactions.id, txn));
    const counted = (await countedTransactions(db, '2026-11-01', '2026-11-30')).filter((r) => r.id === txn);
    expect(counted.reduce((s, r) => s + r.cents, 0)).toBe(2267);
    expect(counted.at(-1)).toMatchObject({ categoryId: id('Shopping'), cents: 300 });
  });

  it('remembers your category for an item next time', async () => {
    const { db, id, txn } = await setup();
    const draft = await draftFromText(db, TARGET, 'ocr', '2026-11-20');
    const items = draft.items.map((i) => (i.description === 'KIDS SHIRT' ? { ...i, categoryId: id('Kids & education') } : i));
    await saveReceipt(db, { ...draft, transactionId: txn, fileName: null, totalCents: draft.totalCents!, items });
    const again = await draftFromText(db, TARGET, 'ocr', '2026-11-20');
    expect(again.items[0]).toMatchObject({ description: 'KIDS SHIRT', categoryId: id('Kids & education') });
  });

  it('undoes the split when you file the transaction under one category, or delete the receipt', async () => {
    const { db, id, txn } = await setup();
    const draft = await draftFromText(db, TARGET, 'ocr', '2026-11-20');
    const { receiptId } = await saveReceipt(db, { ...draft, transactionId: txn, fileName: null, totalCents: draft.totalCents!, items: draft.items });
    await setTransactionCategory(db, txn, id('Groceries'), false);
    expect(await db.select().from(transactionSplits)).toHaveLength(0);
    const [unlinked] = await db.select().from(receipts).where(eq(receipts.id, receiptId));
    expect(unlinked!.transactionId).toBeNull();

    await matchReceipt(db, receiptId, txn);
    expect((await splitsFor(db, [txn])).get(txn)).toHaveLength(2);
    await deleteReceipt(db, receiptId);
    expect(await db.select().from(transactionSplits)).toHaveLength(0);
    const counted = (await countedTransactions(db, '2026-11-01', '2026-11-30')).filter((r) => r.id === txn);
    expect(counted).toHaveLength(1);
  });

  it('saves a receipt with no transaction yet, and files a one-category receipt without splitting', async () => {
    const { db, id, txn } = await setup();
    const { receiptId, splits } = await saveReceipt(db, {
      transactionId: null,
      merchant: 'Corner Market',
      date: '2026-11-18',
      totalCents: 1967,
      taxCents: 0,
      readBy: 'manual',
      fileName: null,
      rawText: null,
      items: [{ description: 'Groceries', amountCents: 1967, categoryId: id('Groceries') }],
    });
    expect(splits).toEqual([]);
    await matchReceipt(db, receiptId, txn);
    expect(await db.select().from(transactionSplits)).toHaveLength(0);
    const [row] = await db.select().from(transactions).where(eq(transactions.id, txn));
    expect(row).toMatchObject({ categoryId: id('Groceries'), categorizedBy: 'user' });
    await expect(saveReceipt(db, { transactionId: txn, merchant: null, date: null, totalCents: 1, taxCents: 0, readBy: 'manual', fileName: null, rawText: null, items: [] })).rejects.toThrow(/item/);
  });
});

describe('looking for a receipt charge in the background (bug #23)', () => {
  const NOW = new Date('2026-11-20T18:00:00Z');
  const later = (hours: number) => new Date(NOW.getTime() + hours * 3_600_000);

  async function waiting() {
    const db = await testDb();
    const cats = await listCategories(db);
    const groceries = cats.find((c) => c.name === 'Groceries' && c.parentId === null)!.id;
    await db.insert(user).values({ id: 'u1', name: 'Sam', email: 'sam@test.local' });
    const [card] = await db.insert(accounts).values({ name: 'Visa', type: 'credit_card' }).returning({ id: accounts.id });
    const save = (merchant: string, totalCents: number) =>
      saveReceipt(
        db,
        {
          transactionId: null,
          merchant,
          date: '2026-11-20',
          totalCents,
          taxCents: 0,
          readBy: 'manual',
          fileName: null,
          rawText: null,
          userId: 'u1',
          items: [{ description: 'Milk', amountCents: totalCents, categoryId: groceries }],
        },
        NOW,
      );
    const charge = async (name: string, amountCents: number, date = '2026-11-21') =>
      (await db.insert(transactions).values({ accountId: card!.id, date, amountCents, name }).returning({ id: transactions.id }))[0]!.id;
    const receipt = async (id: number) => (await db.select().from(receipts).where(eq(receipts.id, id)))[0]!;
    return { db, save, charge, receipt };
  }

  it('keeps looking until the charge posts, then matches it', async () => {
    const { db, save, charge, receipt } = await waiting();
    const { receiptId } = await save('COSTCO', 4210);
    expect(await receipt(receiptId)).toMatchObject({ matchStatus: 'looking', lookUntil: later(72) });
    expect(await lookForCharges(db, later(1), '2026-11-20')).toEqual({ matched: [], gaveUp: [] });

    const txn = await charge('COSTCO WHSE #123', -4210);
    const found = await lookForCharges(db, later(26), '2026-11-21');
    expect(found.matched).toMatchObject([{ receiptId, transactionId: txn, userId: 'u1' }]);
    expect(await receipt(receiptId)).toMatchObject({ transactionId: txn, matchStatus: 'matched', lookUntil: null });
    // Nothing left to look for.
    expect(await lookForCharges(db, later(27), '2026-11-21')).toEqual({ matched: [], gaveUp: [] });
  });

  it('gives up after 3 days, and can look again', async () => {
    const { db, save, charge, receipt } = await waiting();
    const { receiptId } = await save('COSTCO', 4210);
    expect((await lookForCharges(db, later(71), '2026-11-23')).gaveUp).toEqual([]);
    const gave = await lookForCharges(db, later(73), '2026-11-23');
    expect(gave.gaveUp).toMatchObject([{ receiptId, userId: 'u1' }]);
    expect(await receipt(receiptId)).toMatchObject({ matchStatus: 'not_found', transactionId: null });
    // Not looked at again on its own.
    await charge('COSTCO WHSE', -4210, '2026-11-24');
    expect(await lookForCharges(db, later(80), '2026-11-24')).toEqual({ matched: [], gaveUp: [] });

    await keepLooking(db, receiptId, later(80));
    expect((await lookForCharges(db, later(81), '2026-11-24')).matched).toHaveLength(1);
  });

  it('never guesses between two equally likely charges', async () => {
    const { db, save, charge, receipt } = await waiting();
    const { receiptId } = await save('COSTCO', 4210);
    await charge('COSTCO WHSE', -4210);
    await charge('COSTCO GAS', -4210);
    expect((await lookForCharges(db, later(26), '2026-11-21')).matched).toEqual([]);
    expect(await receipt(receiptId)).toMatchObject({ matchStatus: 'looking' });
  });

  it('leaves alone a receipt you unlinked, and finds the posted charge when Plaid replaces a pending one', async () => {
    const { db, save, charge, receipt } = await waiting();
    const { receiptId } = await save('COSTCO', 4210);
    const pending = await charge('COSTCO WHSE', -4210);
    await lookForCharges(db, later(2), '2026-11-21');
    expect(await receipt(receiptId)).toMatchObject({ transactionId: pending });

    await db.delete(transactions).where(eq(transactions.id, pending));
    const posted = await charge('COSTCO WHSE', -4210, '2026-11-22');
    expect((await lookForCharges(db, later(30), '2026-11-22')).matched).toMatchObject([{ transactionId: posted }]);

    await clearSplits(db, posted);
    expect(await receipt(receiptId)).toMatchObject({ transactionId: null, matchStatus: null });
    expect(await lookForCharges(db, later(31), '2026-11-22')).toEqual({ matched: [], gaveUp: [] });
  });

  it('tells whoever scanned it when it matched or gave up', async () => {
    const { db, save, charge } = await waiting();
    await save('COSTCO', 4210);
    await save('CORNER MARKET', 999);
    await charge('COSTCO WHSE', -4210);
    expect(await checkReceipts(db, later(2), async () => undefined)).toEqual({ matched: 1, gaveUp: 0 });
    expect(await checkReceipts(db, later(73), async () => undefined)).toEqual({ matched: 0, gaveUp: 1 });
    const titles = (await db.select().from(notifications)).map((n) => n.title);
    expect(titles).toEqual(['Receipt matched: COSTCO $42.10', 'No charge found for CORNER MARKET $9.99']);
  });
});
