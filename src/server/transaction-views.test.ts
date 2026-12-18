import { describe, expect, it } from 'vitest';
import { accounts, categories, transactions } from '@/db/schema';
import { moneyView, NOT_IN_MONEY_IN, viewTotal } from '@/lib/transaction-views';
import { summarize } from '@/lib/summary';
import { flows, listTransactions } from './data';
import { testDb } from './test-db';

async function setup() {
  const db = await testDb();
  const cats = await db.select().from(categories);
  const travel = cats.find((c) => c.kind === 'expense' && c.parentId === null && c.area === 'personal')!;
  const paycheck = cats.find((c) => c.kind === 'income' && c.name === 'Paycheck')!;
  const transfer = cats.find((c) => c.kind === 'transfer')!;
  const [card] = await db.insert(accounts).values({ name: 'CREDIT CARD', institutionName: 'Capital One', mask: '1234', type: 'credit_card' }).returning({ id: accounts.id });
  const id = card!.id;
  await db.insert(transactions).values([
    { accountId: id, date: '2026-12-01', amountCents: -80000, name: 'Airbnb stay', categoryId: travel.id },
    { accountId: id, date: '2026-12-03', amountCents: 19924, name: 'Airbnb refund', categoryId: travel.id },
    { accountId: id, date: '2026-12-05', amountCents: 38226, name: 'Airbnb refund 2', categoryId: travel.id },
    { accountId: id, date: '2026-12-06', amountCents: -1200, name: 'Coffee', categoryId: null },
    { accountId: id, date: '2026-12-07', amountCents: 400000, name: 'Salary', categoryId: paycheck.id },
    { accountId: id, date: '2026-12-08', amountCents: -2500, name: 'Paycheck correction', categoryId: paycheck.id },
    { accountId: id, date: '2026-12-09', amountCents: -100000, name: 'Card payment', categoryId: transfer.id },
    { accountId: id, date: '2026-12-10', amountCents: 900, name: 'Returned item', categoryId: null },
  ]);
  return db;
}

const names = async (db: Awaited<ReturnType<typeof setup>>, view: string) =>
  (await listTransactions(db, { ...moneyView(view)! })).map((t) => t.name).sort();

describe('Transactions money views (QA 2026-12-18 B2)', () => {
  it('Money out lists no positive rows: refunds have their own view', async () => {
    const db = await setup();
    const out = await listTransactions(db, moneyView('expense')!);
    expect(out.every((t) => t.amountCents < 0)).toBe(true);
    expect(out.map((t) => t.name).sort()).toEqual(['Airbnb stay', 'Coffee']);
    expect(await names(db, 'refunds')).toEqual(['Airbnb refund', 'Airbnb refund 2']);
    expect(await names(db, 'income')).toEqual(['Returned item', 'Salary']);
  });

  it('Cash flow spending = Money out less Refunds (its drill-down lists both, unchanged)', async () => {
    const db = await setup();
    const sum = async (view: string) => (await listTransactions(db, moneyView(view)!)).reduce((s, t) => s + t.amountCents, 0);
    const spending = summarize(await flows(db, '2026-12-01', '2026-12-31')).spending;
    expect(spending).toBe(-(await sum('expense')) - (await sum('refunds')));
    // The drill-down (flow filter) still nets refunds, as Cash flow does.
    const detail = await listTransactions(db, { flow: { kind: 'expense' }, from: '2026-12-01', to: '2026-12-31' });
    expect(-detail.reduce((s, t) => s + t.amountCents, 0)).toBe(spending);
  });

  it('sorts by date or by size, and says each row’s bank', async () => {
    const db = await setup();
    const dates = (rows: { date: string }[]) => rows.map((r) => r.date);
    expect(dates(await listTransactions(db))[0]).toBe('2026-12-10');
    expect(dates(await listTransactions(db, { sort: 'oldest' }))[0]).toBe('2026-12-01');
    expect((await listTransactions(db, { sort: 'largest' })).map((r) => r.amountCents).slice(0, 3)).toEqual([400000, -100000, -80000]);
    expect((await listTransactions(db, { sort: 'smallest' })).map((r) => r.amountCents).slice(0, 2)).toEqual([900, -1200]);
    const [row] = await listTransactions(db, { limit: 1 });
    expect(row).toMatchObject({ accountName: 'CREDIT CARD', accountInstitution: 'Capital One', accountMask: '1234' });
  });

  it('Money in: its total is its own rows; money back under a spending category is never lost (polish 2026-12-18 A5)', async () => {
    const db = await setup();
    const moneyIn = await listTransactions(db, moneyView('income')!);
    const total = viewTotal(moneyIn);
    // List and total use one rule, so they agree.
    expect(total).toEqual({ count: 2, cents: 400900 });
    expect(total.cents).toBe(moneyIn.reduce((s, t) => s + t.amountCents, 0));
    // The +$ rows under a spending category aren't Money in (Cash flow counts them as less spending)...
    const back = await listTransactions(db, moneyView(NOT_IN_MONEY_IN)!);
    expect(back.map((t) => t.name).sort()).toEqual(['Airbnb refund', 'Airbnb refund 2']);
    expect(viewTotal(back)).toEqual({ count: 2, cents: 58150 });
    // ...and every counted row that came in is in exactly one of the two: nothing disappears.
    const cameIn = (await listTransactions(db)).filter((t) => t.amountCents > 0 && t.name !== 'Card payment');
    const listed = [...moneyIn, ...back].map((t) => t.id).sort();
    expect(listed).toEqual(cameIn.map((t) => t.id).sort());
    // Home's Money in is the same rule: income by category (a correction under Paycheck nets it).
    const s = summarize(await flows(db, '2026-12-01', '2026-12-31'));
    expect(s.income).toBe(total.cents - 2500);
  });
});
