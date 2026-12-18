import { describe, expect, it } from 'vitest';
import { addProperty } from '@/db/defaults';
import { categories, plaidItems } from '@/db/schema';
import { cardBenefitName, guessCategory, matchFlags, matchRule, plaidCategoryName } from './categorize';
import { flows, listAccounts, listHoldings, listTransactions, netWorthByMonth, reviewCount } from './data';
import { createFakePlaid, tx } from './fake-plaid';
import { createRule, setTransactionCategory, setTransactionFlags, updateTransaction } from './mutations';
import { connectItem, disconnectItem, syncAll, syncItem } from './sync';
import { investmentTotals } from '@/lib/investment-totals';
import { recentEvents } from './events';
import { testDb } from './test-db';

const opts = { today: '2026-11-17', now: new Date('2026-11-17T12:00:00Z') };

async function categoryId(db: Awaited<ReturnType<typeof testDb>>, name: string) {
  const all = await db.select().from(categories);
  // "Property 1/Rent" is a type under an investment property.
  const [parentName, childName] = name.includes('/') ? name.split('/') : [null, name];
  const parent = parentName ? all.find((c) => c.name === parentName && c.kind === 'group') : null;
  const found = all.find((c) => c.name === childName && (parent ? c.parentId === parent.id : c.parentId === null));
  if (!found) throw new Error(`no category ${name}`);
  return found.id;
}

const byName = async (db: Awaited<ReturnType<typeof testDb>>) =>
  new Map((await listTransactions(db)).map((t) => [t.name, t]));

describe('categorize', () => {
  it('maps Plaid categories and spots card benefits', () => {
    expect(plaidCategoryName('INCOME_WAGES')).toBe('Paycheck');
    expect(plaidCategoryName('FOOD_AND_DRINK_FAST_FOOD')).toBe('Restaurants');
    expect(plaidCategoryName('TRANSFER_IN_ACCOUNT_TRANSFER')).toBeNull();
    expect(cardBenefitName('Uber Cash Statement Credit')).toBe('Statement credit');
    expect(cardBenefitName('POINTS REDEMPTION TRAVEL')).toBe('Points redemption');
    expect(cardBenefitName('Cashback reward')).toBe('Points redemption');
    expect(cardBenefitName('Cash back')).toBe('Cash back');
    expect(cardBenefitName('AUTOPAY PAYMENT - THANK YOU')).toBeNull();
    expect(cardBenefitName('AMAZON RETURN')).toBeNull();
  });

  it('prefers account rules, then the longest match', () => {
    const rules = [
      { id: 1, match: 'zelle', accountId: null, categoryId: 10 },
      { id: 2, match: 'zelle from jane', accountId: null, categoryId: 20 },
      { id: 3, match: 'zelle', accountId: 7, categoryId: 30 },
    ];
    expect(matchRule(rules, 'Zelle from Jane Doe', 1)?.id).toBe(2);
    expect(matchRule(rules, 'Zelle from Jane Doe', 7)?.id).toBe(3);
    expect(matchRule(rules, 'Venmo', 1)).toBeNull();
    const guess = guessCategory({
      text: 'Refund',
      amountCents: 500,
      accountId: 1,
      accountType: 'credit_card',
      plaidDetailed: 'GENERAL_MERCHANDISE_ONLINE_MARKETPLACES',
      rules: [],
      categoryIdByName: new Map([['shopping', 4]]),
    });
    expect(guess).toEqual({ categoryId: 4, by: 'auto' });
  });
});

describe('bank sync', () => {
  it('connects, saves balances and files transactions', async () => {
    const db = await testDb();
    const fake = createFakePlaid();
    fake.add(
      tx({
        transaction_id: 't_pay',
        amount: -4200,
        date: '2026-11-01',
        name: 'ACME CORP PAYROLL',
        personal_finance_category: { primary: 'INCOME', detailed: 'INCOME_WAGES' },
      }),
      tx({
        transaction_id: 't_rent',
        amount: -2400,
        date: '2026-11-02',
        name: 'Zelle from Jane Tenant',
        personal_finance_category: { primary: 'TRANSFER_IN', detailed: 'TRANSFER_IN_ACCOUNT_TRANSFER' },
      }),
      tx({
        transaction_id: 't_grocery',
        account_id: 'acc_card',
        amount: 84.12,
        date: '2026-11-03',
        name: 'WHOLE FOODS #123',
        merchant_name: 'Whole Foods',
        personal_finance_category: { primary: 'FOOD_AND_DRINK', detailed: 'FOOD_AND_DRINK_GROCERIES' },
      }),
      tx({ transaction_id: 't_credit', account_id: 'acc_card', amount: -15, date: '2026-11-04', name: 'Uber Cash Statement Credit' }),
      tx({
        transaction_id: 't_cardpay',
        account_id: 'acc_card',
        amount: -500,
        date: '2026-11-05',
        name: 'AUTOPAY PAYMENT',
        personal_finance_category: { primary: 'LOAN_PAYMENTS', detailed: 'LOAN_PAYMENTS_CREDIT_CARD_PAYMENT' },
      }),
    );
    const result = await connectItem(db, fake.port, 'public-bank', 'banking', opts);
    expect(result).toMatchObject({ ok: true, institution: 'Chase', added: 5 });

    const rows = await byName(db);
    const cat = async (name: string) => (await db.select().from(categories)).find((c) => c.id === rows.get(name)?.categoryId)?.name ?? null;
    expect(rows.get('ACME CORP PAYROLL')?.amountCents).toBe(420000);
    expect(await cat('ACME CORP PAYROLL')).toBe('Paycheck');
    expect(await cat('Zelle from Jane Tenant')).toBeNull();
    expect(rows.get('WHOLE FOODS #123')).toMatchObject({ amountCents: -8412, merchant: 'Whole Foods' });
    expect(await cat('WHOLE FOODS #123')).toBe('Groceries');
    expect(await cat('Uber Cash Statement Credit')).toBe('Statement credit');
    expect(await cat('AUTOPAY PAYMENT')).toBe('Credit card payment');
    expect(await reviewCount(db)).toBe(1);

    // File the rent and remember it: next month's rent is filed automatically.
    const rent = await categoryId(db, 'Property 1/Rent');
    const filed = await setTransactionCategory(db, rows.get('Zelle from Jane Tenant')!.id, rent, true);
    expect(filed.ruleText).toBe('Zelle from Jane Tenant');
    fake.add(tx({ transaction_id: 't_rent2', amount: -2400, date: '2026-12-01', name: 'Zelle from Jane Tenant' }));
    await syncAll(db, fake.port, opts);
    expect(await listTransactions(db)).toHaveLength(6);
    const december = (await listTransactions(db, { from: '2026-12-01' }))[0];
    expect(december?.categoryId).toBe(rent);
    expect(december?.categorizedBy).toBe('rule');

    const report = await flows(db, '2026-11-01', '2026-12-31');
    const sum = (area: string, kind: string) =>
      report.filter((r) => r.area === area && r.kind === kind).reduce((s, r) => s + r.cents, 0);
    expect(sum('job', 'income')).toBe(420000);
    expect(sum('rental', 'income')).toBe(480000);
    expect(sum('card_benefit', 'income')).toBe(1500);
    expect(sum('personal', 'expense')).toBe(8412);
    // Card payments are transfers and stay out of income and spending.
    expect(report.some((r) => r.cents === 50000 || r.cents === -50000)).toBe(false);

    const accountsSeen = await netWorthByMonth(db, 1);
    expect(accountsSeen.at(-1)?.cents).toBe(520025 - 81240);
  });

  it('keeps your edits when a pending charge posts, and drops removed rows', async () => {
    const db = await testDb();
    const fake = createFakePlaid();
    fake.add(
      tx({ transaction_id: 'p1', amount: 42, date: '2026-11-03', name: 'HARDWARE STORE', pending: true }),
      tx({ transaction_id: 'gone', amount: 9, date: '2026-11-03', name: 'DUPLICATE' }),
    );
    await connectItem(db, fake.port, 'public-bank', 'banking', opts);
    const pending = (await byName(db)).get('HARDWARE STORE')!;
    expect(pending.pending).toBe(true);
    const repairs = await categoryId(db, 'Property 1/Repairs & maintenance');
    await setTransactionCategory(db, pending.id, repairs, false);
    await updateTransaction(db, pending.id, { notes: 'Faucet at the rental' });

    fake.remove('p1');
    fake.remove('gone');
    fake.add(tx({ transaction_id: 'posted1', pending_transaction_id: 'p1', amount: 43.5, date: '2026-11-04', name: 'HARDWARE STORE' }));
    await syncAll(db, fake.port, opts);
    const rows = await listTransactions(db);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      id: pending.id,
      pending: false,
      amountCents: -4350,
      date: '2026-11-04',
      categoryId: repairs,
      notes: 'Faucet at the rental',
    });
  });

  it('applies a new rule to past transactions but not to ones you filed by hand', async () => {
    const db = await testDb();
    const fake = createFakePlaid();
    fake.add(
      tx({ transaction_id: 'a', amount: 30, date: '2026-10-01', name: 'FIGMA SUBSCRIPTION' }),
      tx({ transaction_id: 'b', amount: 30, date: '2026-11-01', name: 'FIGMA SUBSCRIPTION' }),
    );
    await connectItem(db, fake.port, 'public-bank', 'banking', opts);
    const rows = await listTransactions(db);
    const personal = await categoryId(db, 'Subscriptions');
    await setTransactionCategory(db, rows[0]!.id, personal, false);
    const software = await categoryId(db, 'Software & tools');
    expect(await createRule(db, 'figma', software)).toBe(1);
    const after = await listTransactions(db);
    expect(after.map((r) => r.categoryId).sort()).toEqual([personal, software].sort());
  });

  it('loads a long history in batches and keeps the connection if a later step fails', async () => {
    const db = await testDb();
    const fake = createFakePlaid();
    fake.state.pageSize = 250;
    fake.add(
      ...Array.from({ length: 1200 }, (_, i) =>
        tx({ transaction_id: `bulk${i}`, amount: 1 + i / 100, date: '2026-10-01', name: `SHOP ${i}` }),
      ),
    );
    const result = await connectItem(db, fake.port, 'public-bank', 'banking', opts);
    expect(result.added).toBe(1200);
    expect(await listTransactions(db, { limit: 5000 })).toHaveLength(1200);

    const broken = createFakePlaid();
    broken.port.getAccounts = async () => {
      throw new Error('bank is down');
    };
    const db2 = await testDb();
    const failed = await connectItem(db2, broken.port, 'public-bank', 'banking', opts);
    expect(failed.ok).toBe(false);
    expect(await db2.select().from(plaidItems)).toHaveLength(1);
  });

  it('keeps each property apart and never files a bill under a property by name', async () => {
    const db = await testDb();
    await addProperty(db, 'Property 2', 101);
    const fake = createFakePlaid();
    fake.add(
      tx({
        transaction_id: 'u1',
        amount: 120,
        date: '2026-11-08',
        name: 'CITY POWER',
        personal_finance_category: { primary: 'RENT_AND_UTILITIES', detailed: 'RENT_AND_UTILITIES_GAS_AND_ELECTRICITY' },
      }),
    );
    await connectItem(db, fake.port, 'public-bank', 'banking', opts);
    const [bill] = await listTransactions(db);
    expect(bill?.categoryId).toBe(await categoryId(db, 'Utilities'));
    const p1 = await categoryId(db, 'Property 1/Utilities');
    const p2 = await categoryId(db, 'Property 2/Utilities');
    expect(new Set([bill?.categoryId, p1, p2]).size).toBe(3);

    await setTransactionCategory(db, bill!.id, p2, false);
    const report = await flows(db, '2026-11-01', '2026-11-30');
    expect(report).toEqual([expect.objectContaining({ area: 'rental', kind: 'expense', categoryId: p2, cents: 12000 })]);
  });

  it('lists exactly the transactions behind each Cash flow number', async () => {
    const db = await testDb();
    const fake = createFakePlaid();
    fake.add(
      tx({ transaction_id: 'r1', amount: -2000, date: '2026-11-03', name: 'Zelle from Tenant' }),
      tx({ transaction_id: 'r2', amount: 1650, date: '2026-11-05', name: 'MORTGAGE CO' }),
      tx({ transaction_id: 'r3', amount: 40, date: '2026-11-06', name: 'HARDWARE' }),
      tx({ transaction_id: 'r4', amount: -40, date: '2026-11-07', name: 'HARDWARE REFUND' }),
      tx({ transaction_id: 'x1', amount: 500, date: '2026-11-08', name: 'TRANSFER TO SAVINGS', personal_finance_category: { primary: 'TRANSFER_OUT', detailed: 'TRANSFER_OUT_SAVINGS' } }),
      tx({ transaction_id: 'u1', amount: 12, date: '2026-11-09', name: 'UNKNOWN SHOP' }),
    );
    await connectItem(db, fake.port, 'public-bank', 'banking', opts);
    const byName = new Map((await listTransactions(db)).map((t) => [t.name, t.id]));
    await setTransactionCategory(db, byName.get('Zelle from Tenant')!, await categoryId(db, 'Property 1/Rent'), false);
    await setTransactionCategory(db, byName.get('MORTGAGE CO')!, await categoryId(db, 'Property 1/Mortgage'), false);
    const repairs = await categoryId(db, 'Property 1/Repairs & maintenance');
    await setTransactionCategory(db, byName.get('HARDWARE')!, repairs, false);
    await setTransactionCategory(db, byName.get('HARDWARE REFUND')!, repairs, false);

    const report = await flows(db, '2026-11-01', '2026-11-30');
    const total = (area: string, kind: string) => report.filter((r) => r.area === area && r.kind === kind).reduce((s, r) => s + r.cents, 0);
    const listed = async (area: 'rental' | 'personal', kind: 'income' | 'expense') =>
      (await listTransactions(db, { flow: { area, kind }, from: '2026-11-01', to: '2026-11-30', limit: 5000 })).reduce(
        (s, r) => s + (kind === 'income' ? r.amountCents : -r.amountCents),
        0,
      );
    expect(await listed('rental', 'income')).toBe(total('rental', 'income'));
    expect(await listed('rental', 'expense')).toBe(total('rental', 'expense'));
    expect(total('rental', 'expense')).toBe(165000);
    // The transfer is left out; the uncategorized purchase counts as personal spending.
    expect(await listed('personal', 'expense')).toBe(1200);
    expect(await listed('personal', 'expense')).toBe(total('personal', 'expense'));
  });

  it('marks a connection that needs sign-in and recovers', async () => {
    const db = await testDb();
    const fake = createFakePlaid();
    await connectItem(db, fake.port, 'public-bank', 'banking', opts);
    fake.state.loginRequired = true;
    const [failed] = await syncAll(db, fake.port, opts);
    expect(failed).toMatchObject({ ok: false, message: 'Chase needs you to sign in again. Tap Reconnect.' });
    expect((await db.select().from(plaidItems))[0]?.status).toBe('login_required');
    fake.state.loginRequired = false;
    const [ok] = await syncAll(db, fake.port, opts);
    expect(ok?.ok).toBe(true);
    expect((await db.select().from(plaidItems))[0]?.status).toBe('ok');
  });

  it('asks you to sign in once per break, not on every refresh while it lasts (bug #28)', async () => {
    const db = await testDb();
    const fake = createFakePlaid();
    await connectItem(db, fake.port, 'public-bank', 'banking', opts);
    fake.state.loginRequired = true;
    const [first] = await syncAll(db, fake.port, opts);
    expect(first).toMatchObject({ ok: false, needsLogin: true });
    // Cron, Home's stale check, webhooks and Refresh keep trying while it's broken: no new ask.
    const [again] = await syncAll(db, fake.port, opts);
    expect(again).toMatchObject({ ok: false, needsLogin: false });
    expect(again?.message).toBe('Chase needs you to sign in again. Tap Reconnect.');
    // Once reconnected, the next break asks again.
    fake.state.loginRequired = false;
    await syncAll(db, fake.port, opts);
    fake.state.loginRequired = true;
    const [nextBreak] = await syncAll(db, fake.port, opts);
    expect(nextBreak?.needsLogin).toBe(true);
  });
});

describe('investments', () => {
  it('saves holdings and account values, and drops sold positions', async () => {
    const db = await testDb();
    const fake = createFakePlaid();
    const result = await connectItem(db, fake.port, 'public-invest', 'investments', opts);
    expect(result).toMatchObject({ ok: true, institution: 'Fidelity', holdings: 4 });
    const list = await listHoldings(db);
    expect(list[0]).toMatchObject({ ticker: 'VTI', accountName: 'Roth IRA', valueCents: 4799500 });
    const aapl = list.find((h) => h.ticker === 'AAPL');
    expect(aapl).toMatchObject({ quantity: 20, price: 231.5, costBasisCents: 300000 });
    expect(list.find((h) => h.ticker === 'SPAXX')?.costBasisCents).toBeNull();

    fake.state.holdings = fake.state.holdings.filter((h) => h.security_id !== 'sec_aapl');
    const item = (await db.select().from(plaidItems))[0]!;
    await syncItem(db, fake.port, item.id, opts);
    expect((await listHoldings(db)).map((h) => h.ticker).sort()).toEqual(['SPAXX', 'VTI', 'VTI']);

    await disconnectItem(db, fake.port, item.id);
    expect(fake.state.removed).toHaveLength(1);
    expect(await db.select().from(plaidItems)).toHaveLength(0);
    expect((await listHoldings(db)).length).toBe(3);
  });

  it('keeps the last known cost when a refresh sends none for the same shares, so the gain stays put (QA 2026-12-18)', async () => {
    const db = await testDb();
    const fake = createFakePlaid();
    await connectItem(db, fake.port, 'public-invest', 'investments', opts);
    const item = (await db.select().from(plaidItems))[0]!;
    const headline = async () => {
      const accounts = (await listAccounts(db)).filter((a) => a.type === 'investment' || a.type === 'retirement');
      return investmentTotals(accounts, await listHoldings(db));
    };
    const before = await headline();
    expect(before).toMatchObject({ costCents: 4_400_000, missingCostCount: 0 });

    // The brokerage sends no cost basis for AAPL and the IRA's VTI this time; shares unchanged.
    for (const h of fake.state.holdings) if (h.security_id === 'sec_aapl' || h.account_id === 'acc_ira') h.cost_basis = null;
    await syncItem(db, fake.port, item.id, opts);
    const after = await headline();
    expect([after.gainCents, after.costCents, after.missingCostCount]).toEqual([before.gainCents, before.costCents, 0]);
    expect((await recentEvents(db)).map((e) => e.message)).toContain(
      'Fidelity sent no cost basis for 1 holding in Roth IRA with the same shares as before; kept the last cost it sent',
    );

    // A different share count is a buy or sale with a cost nobody knows yet: left out, and said so.
    const aapl = fake.state.holdings.find((h) => h.security_id === 'sec_aapl')!;
    aapl.quantity = 25;
    aapl.institution_value = 5787.5;
    await syncItem(db, fake.port, item.id, opts);
    const bought = await headline();
    expect([bought.missingCostCount, bought.missingCostValueCents, bought.costCents]).toEqual([1, 578_750, 4_100_000]);
  });

  it('on staging/previews, disconnecting leaves the shared Plaid connection alone', async () => {
    const db = await testDb();
    const fake = createFakePlaid();
    await connectItem(db, fake.port, 'public-invest', 'investments', opts);
    const item = (await db.select().from(plaidItems))[0]!;
    const before = process.env.VERCEL_ENV;
    process.env.VERCEL_ENV = 'preview';
    try {
      await disconnectItem(db, fake.port, item.id);
    } finally {
      if (before === undefined) delete process.env.VERCEL_ENV;
      else process.env.VERCEL_ENV = before;
    }
    expect(fake.state.removed).toHaveLength(0);
    expect(await db.select().from(plaidItems)).toHaveLength(0);
  });
});

describe('business investment properties', () => {
  it('adds properties and types, and refuses duplicates within one property', async () => {
    const { createCategory, createProperty } = await import('./mutations');
    const db = await testDb();
    const oak = await createProperty(db, '12 Oak St');
    await createCategory(db, { name: 'Pest control', kind: 'expense', area: 'rental', parentId: oak });
    await expect(createCategory(db, { name: 'pest control', kind: 'expense', area: 'personal', parentId: oak })).rejects.toThrow(/already/);
    await expect(createProperty(db, '12 oak st')).rejects.toThrow(/already/);
    const all = await db.select().from(categories);
    const types = all.filter((c) => c.parentId === oak).map((c) => c.name);
    expect(types).toContain('Rent');
    expect(types).toContain('Other income');
    expect(types).toContain('Pest control');
    expect(all.find((c) => c.name === 'Pest control')?.area).toBe('rental');
  });
});

describe('recurring and fixed costs', () => {
  it('picks the longest matching merchant mark', () => {
    const rules = [
      { match: 'netflix', recurring: true, fixedCost: false },
      { match: 'netflix kids', recurring: true, fixedCost: true },
    ];
    expect(matchFlags(rules, 'NETFLIX.COM')).toEqual({ recurring: true, fixedCost: false });
    expect(matchFlags(rules, 'Netflix Kids plan')).toEqual({ recurring: true, fixedCost: true });
    expect(matchFlags(rules, 'Hulu')).toEqual({ recurring: false, fixedCost: false });
  });

  it('marks a merchant, past and future, and totals it on Cash flow', async () => {
    const db = await testDb();
    const fake = createFakePlaid();
    fake.add(
      tx({ transaction_id: 'a1', amount: 15.49, date: '2026-10-05', name: 'NETFLIX.COM', merchant_name: 'Netflix' }),
      tx({ transaction_id: 'a2', amount: 15.49, date: '2026-11-05', name: 'NETFLIX.COM', merchant_name: 'Netflix' }),
      tx({ transaction_id: 'a3', amount: 84.12, date: '2026-11-06', name: 'WHOLE FOODS #123', merchant_name: 'Whole Foods' }),
    );
    await connectItem(db, fake.port, 'public-bank', 'banking', opts);
    const rows = await byName(db);
    const first = [...(await listTransactions(db))].find((t) => t.date === '2026-10-05')!;

    // Without "remember", only that transaction changes.
    const one = await setTransactionFlags(db, first.id, { recurring: true, fixedCost: false }, false);
    expect(one.alsoUpdated).toBe(0);
    expect((await listTransactions(db, { recurring: true })).map((t) => t.date)).toEqual(['2026-10-05']);

    // With "remember", the other Netflix charge is marked, and next month's is marked on sync.
    const all = await setTransactionFlags(db, first.id, { recurring: true, fixedCost: true }, true);
    expect(all).toMatchObject({ alsoUpdated: 1, merchant: 'Netflix' });
    fake.add(tx({ transaction_id: 'a4', amount: 15.49, date: '2026-12-05', name: 'NETFLIX.COM', merchant_name: 'Netflix' }));
    await syncAll(db, fake.port, opts);
    const netflix = (await listTransactions(db, { fixedCost: true })).map((t) => t.date).sort();
    expect(netflix).toEqual(['2026-10-05', '2026-11-05', '2026-12-05']);
    expect((await listTransactions(db, { q: 'Whole Foods' }))[0]).toMatchObject({ recurring: false, fixedCost: false });
    expect(rows.get('WHOLE FOODS #123')?.recurring).toBe(false);

    // Cash flow totals, and the same rows behind the tile's breakdown.
    const report = await flows(db, '2026-10-01', '2026-12-31');
    const sum = (flag: 'recurring' | 'fixedCost') =>
      report.filter((r) => r.kind === 'expense' && r[flag]).reduce((s, r) => s + r.cents, 0);
    expect(sum('fixedCost')).toBe(3 * 1549);
    expect(sum('recurring')).toBe(3 * 1549);
    const behind = await listTransactions(db, { flow: { kind: 'expense', flag: 'fixed' }, from: '2026-10-01', to: '2026-12-31' });
    expect(behind.reduce((s, r) => s - r.amountCents, 0)).toBe(sum('fixedCost'));

    // Turning both marks off for the merchant clears it everywhere and stops future marking.
    await setTransactionFlags(db, first.id, { recurring: false, fixedCost: false }, true);
    expect(await listTransactions(db, { recurring: true })).toHaveLength(0);
    fake.add(tx({ transaction_id: 'a5', amount: 15.49, date: '2027-01-05', name: 'NETFLIX.COM', merchant_name: 'Netflix' }));
    await syncAll(db, fake.port, { today: '2027-01-06', now: new Date('2027-01-06T12:00:00Z') });
    expect(await listTransactions(db, { recurring: true })).toHaveLength(0);
  });
});
