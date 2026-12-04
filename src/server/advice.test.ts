import { describe, expect, it } from 'vitest';
import { buildCashFlowPrompt, merchantLines } from '@/lib/advice';
import { monthPeriod, yearPeriod } from '@/lib/periods';
import { AI_DAILY_LIMIT, cashFlowAdvice, cashFlowPrompt } from './advice';
import type { AiPort } from './ai';
import { listTransactions } from './data';
import { createFakePlaid, tx } from './fake-plaid';
import { setTransactionFlags, updateTransaction } from './mutations';
import { connectItem } from './sync';
import { testDb } from './test-db';

const opts = { today: '2026-11-17', now: new Date('2026-11-17T12:00:00Z') };

function fakeAi() {
  const calls: string[] = [];
  const ai: AiPort = {
    model: 'fake-model',
    async suggest(prompt) {
      calls.push(prompt);
      return `- Ask about a cheaper plan (${calls.length})`;
    },
  };
  return { ai, calls };
}

async function setup() {
  const db = await testDb();
  const fake = createFakePlaid();
  fake.add(
    tx({ transaction_id: 'p1', amount: -4000, date: '2026-10-01', name: 'ACME CORP PAYROLL', personal_finance_category: { primary: 'INCOME', detailed: 'INCOME_WAGES' } }),
    tx({ transaction_id: 'p2', amount: -4000, date: '2026-11-01', name: 'ACME CORP PAYROLL', personal_finance_category: { primary: 'INCOME', detailed: 'INCOME_WAGES' } }),
    tx({ transaction_id: 'i1', amount: 142.4, date: '2026-10-03', name: 'GEICO *AUTO 8005551234 CA', merchant_name: 'Geico' }),
    tx({ transaction_id: 'i2', amount: 142.4, date: '2026-11-03', name: 'GEICO *AUTO 8005551234 CA', merchant_name: 'Geico' }),
    tx({ transaction_id: 'g1', amount: 600, date: '2026-11-05', name: 'WHOLE FOODS #123', merchant_name: 'Whole Foods', personal_finance_category: { primary: 'FOOD_AND_DRINK', detailed: 'FOOD_AND_DRINK_GROCERIES' } }),
  );
  await connectItem(db, fake.port, 'public-bank', 'banking', opts);
  const geico = (await listTransactions(db)).find((t) => t.merchant === 'Geico')!;
  await updateTransaction(db, geico.id, { notes: 'Policy 99-SECRET-123' });
  await setTransactionFlags(db, geico.id, { recurring: true, fixedCost: true }, true);
  return db;
}

describe('cash flow prompt', () => {
  it('covers income, shares of income, spending categories and merchants, but nothing private', async () => {
    const db = await setup();
    const prompt = (await cashFlowPrompt(db, yearPeriod(2026)))!;
    expect(prompt).toContain('Money in: $8,000');
    expect(prompt).toContain('Fixed costs: $285 (4% of income');
    expect(prompt).toContain('Job income: $8,000');
    expect(prompt).toContain('Groceries: $600');
    expect(prompt).toContain('% of spending');
    expect(prompt).toContain('Geico | ');
    expect(prompt).toContain('2 payments, about $142 each, $285 total');
    expect(prompt).toContain('Whole Foods');
    expect(prompt).not.toContain('SECRET');
    expect(prompt).not.toContain('8005551234');
    expect(prompt).not.toMatch(/\d{4}-\d{2}-\d{2}/);
  });

  it('works with no fixed costs marked, and says so', async () => {
    const db = await testDb();
    const fake = createFakePlaid();
    fake.add(tx({ transaction_id: 'x1', amount: 50, date: '2026-11-05', name: 'COFFEE SHOP' }));
    await connectItem(db, fake.port, 'public-bank', 'banking', opts);
    const prompt = (await cashFlowPrompt(db, monthPeriod('2026-11')))!;
    expect(prompt).toContain('none marked as fixed yet');
    expect(prompt).toContain('Money in: $0');
    expect(prompt).toContain('n/a');
  });

  it('is null when nothing moved in the period', async () => {
    const db = await setup();
    expect(await cashFlowPrompt(db, monthPeriod('2026-08'))).toBeNull();
  });

  it('folds small merchants together', () => {
    const rows = Array.from({ length: 20 }, (_, i) => ({
      merchant: `Shop ${i}`,
      name: `SHOP ${i}`,
      categoryName: 'Shopping',
      amountCents: -(1000 + i * 100),
      recurring: false,
    }));
    const lines = merchantLines(rows, 15);
    expect(lines).toHaveLength(16);
    expect(lines.at(-1)?.merchant).toBe('5 smaller merchants');
    expect(
      buildCashFlowPrompt({
        label: 'November 2026',
        incomeDollars: 0,
        spendingDollars: 500,
        fixedDollars: 0,
        recurringDollars: 0,
        incomeBySource: [],
        categories: [],
        fixedLines: [],
        otherLines: lines,
      }),
    ).toContain('November 2026');
  });
});

describe('cash flow suggestions', () => {
  it('saves the answer, reuses it, and asks again only on request', async () => {
    const db = await setup();
    const { ai, calls } = fakeAi();
    const now = new Date('2026-11-18T10:00:00Z');
    const first = await cashFlowAdvice(db, ai, yearPeriod(2026), { now });
    expect(first).toMatchObject({ cached: false, callsLeft: AI_DAILY_LIMIT - 1 });
    const again = await cashFlowAdvice(db, ai, yearPeriod(2026), { now });
    expect(again).toMatchObject({ cached: true, text: first.text });
    expect(calls).toHaveLength(1);
    const fresh = await cashFlowAdvice(db, ai, yearPeriod(2026), { now, refresh: true });
    expect(fresh.cached).toBe(false);
    expect(calls).toHaveLength(2);
  });

  it('asks again when the numbers change', async () => {
    const db = await setup();
    const { ai, calls } = fakeAi();
    await cashFlowAdvice(db, ai, yearPeriod(2026));
    const food = (await listTransactions(db)).find((t) => t.merchant === 'Whole Foods')!;
    await setTransactionFlags(db, food.id, { recurring: false, fixedCost: true }, false);
    await cashFlowAdvice(db, ai, yearPeriod(2026));
    expect(calls).toHaveLength(2);
  });

  it('stops at the daily limit and starts again the next day', async () => {
    const db = await setup();
    const { ai } = fakeAi();
    const now = new Date('2026-11-18T10:00:00Z');
    for (let i = 0; i < AI_DAILY_LIMIT; i += 1) await cashFlowAdvice(db, ai, yearPeriod(2026), { now, refresh: true });
    await expect(cashFlowAdvice(db, ai, yearPeriod(2026), { now, refresh: true })).rejects.toThrow(/daily limit/);
    // A saved answer is still shown once the limit is reached.
    expect((await cashFlowAdvice(db, ai, yearPeriod(2026), { now })).cached).toBe(true);
    const tomorrow = new Date('2026-11-19T11:00:00Z');
    expect((await cashFlowAdvice(db, ai, yearPeriod(2026), { now: tomorrow, refresh: true })).cached).toBe(false);
  });

  it('explains when there is nothing to advise on', async () => {
    const db = await setup();
    await expect(cashFlowAdvice(db, fakeAi().ai, monthPeriod('2026-08'))).rejects.toThrow(/no money in or out/);
  });
});
