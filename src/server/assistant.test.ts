import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { accounts, assistantRequests, categories, incomeSources, rules, stoppedPredictions, transactions, user } from '@/db/schema';
import { AiFailure } from './ai';
import { askTally, ASSISTANT_DAILY_LIMIT, confirmTally, recentTally, refineTally, undoTally, type Card, type Reader } from './assistant';
import { createIncomeSource } from './income';
import { addManualTransaction } from './manual-transactions';
import { setFeatures } from './mutations';
import { addManualAccount } from './statement-import';
import { testDb } from './test-db';

// These features can only be on once a Gemini key is set up; the tests fake every Gemini answer.
beforeEach(() => vi.stubEnv('GEMINI_API_KEY', 'test-key'));
afterEach(() => vi.unstubAllEnvs());

// A Friday.
const today = '2026-12-04';
const now = new Date('2026-12-04T18:00:00Z');

/** Stands in for Gemini: always answers with these actions. */
const gemini =
  (...actions: Record<string, unknown>[]): Reader =>
  async () => ({ actions });

async function setup() {
  const db = await testDb();
  await db.insert(user).values([
    { id: 'A', name: 'Alex Salyan', email: 'a@x.test' },
    { id: 'B', name: 'Sam', email: 'b@x.test' },
  ]);
  await setFeatures(db, 'A', ['assistant']);
  const checking = await addManualAccount(db, { name: 'Rewards Checking', institutionName: 'American Express', mask: '2684', type: 'checking' });
  const [chase] = await db
    .insert(accounts)
    .values({ plaidAccountId: 'p1', name: 'Chase Freedom', type: 'credit_card', institutionName: 'Chase' })
    .returning({ id: accounts.id });
  const cats = await db.select().from(categories);
  const cat = (name: string, kind = 'expense') => cats.find((c) => c.name === name && c.kind === kind)!;
  const bank = async (date: string, amountCents: number, name: string, extra: Partial<typeof transactions.$inferInsert> = {}) => {
    const [row] = await db
      .insert(transactions)
      .values({ accountId: chase!.id, date, amountCents, name, merchant: name, plaidTransactionId: `${name}-${date}-${amountCents}`, ...extra })
      .returning({ id: transactions.id });
    return row!.id;
  };
  return { db, checking, chase: chase!.id, cat, bank };
}

const proposalOf = (card: Card | undefined) => {
  if (!card || !('proposal' in card)) throw new Error(`Expected a card to confirm, got ${JSON.stringify(card)}`);
  return card.proposal;
};
const replyOf = (card: Card | undefined) => {
  if (!card || !('reply' in card)) throw new Error(`Expected a reply, got ${JSON.stringify(card)}`);
  return card.reply.text;
};

describe('Ask Tally: turned off by default', () => {
  it('refuses until the person turns it on', async () => {
    const { db } = await setup();
    await expect(askTally(db, 'B', 'income of $400 on Nov 20', null, today, now)).rejects.toThrow(/turned off/);
  });
});

describe('Ask Tally: one-time income and expenses', () => {
  it('turns “income of $400 for November 20” into a card for 11/20/2026, and adds it only on confirm', async () => {
    const { db, checking, cat } = await setup();
    const [card] = await askTally(db, 'A', 'I need to enter an income of $400 for the date November 20', gemini({ tool: 'addEntry', kind: 'income', amount: 400, date: 'November 20' }), today, now);
    const p = proposalOf(card);
    expect(p.title).toBe('Add one-time income');
    expect(p.form).toMatchObject({ kind: 'income', amountCents: 40000, date: '2026-11-20', account: { selected: checking }, category: { selected: cat('Paycheck', 'income').id } });
    expect(p.ready).toBe(true);
    expect(await db.select().from(transactions).where(eq(transactions.source, 'manual'))).toHaveLength(0);

    const done = await confirmTally(db, 'A', card!.requestId, {}, today);
    expect(done.result).toBe('Added income of $400.00 on Fri, Nov 20, 2026: Paycheck.');
    const [row] = await db.select().from(transactions).where(eq(transactions.source, 'manual'));
    expect(row).toMatchObject({ amountCents: 40000, date: '2026-11-20', accountId: checking, createdBy: 'A', categoryId: cat('Paycheck', 'income').id });

    await expect(confirmTally(db, 'A', card!.requestId, {}, today)).rejects.toThrow(/already made/);
    expect(await undoTally(db, 'A', card!.requestId, today)).toBe('Removed the entry.');
    expect(await db.select().from(transactions).where(eq(transactions.source, 'manual'))).toHaveLength(0);
    await expect(undoTally(db, 'A', card!.requestId, today)).rejects.toThrow(/can’t be undone/);
  });

  it('reads the same sentence without Gemini', async () => {
    const { db } = await setup();
    const [card] = await askTally(db, 'A', 'I need to enter an income of $400 for the date November 20', null, today, now);
    expect(proposalOf(card).form).toMatchObject({ kind: 'income', amountCents: 40000, date: '2026-11-20' });
    const [row] = await db.select().from(assistantRequests);
    expect(row).toMatchObject({ via: 'built-in', status: 'proposed', userId: 'A' });
  });

  it('falls back to the built-in reader when Gemini fails, and says so when it can’t', async () => {
    const { db } = await setup();
    const down: Reader = async () => {
      throw new AiFailure('Could not reach Gemini. Try again in a moment.');
    };
    expect(proposalOf((await askTally(db, 'A', 'spent $35 at the farmers market yesterday', down, today, now))[0]).form).toMatchObject({
      kind: 'expense',
      amountCents: 3500,
      date: '2026-12-03',
      description: 'Farmers market',
    });
    await expect(askTally(db, 'A', 'I cancelled Hulu', down, today, now)).rejects.toThrow(/Could not reach Gemini/);
    // Not one plain entry: no guessed expense card (staging, 2026-12-04).
    await expect(
      askTally(db, 'A', 'Almond Creek mortgage balance is $322,000 as of Dec 1, and add a $40k car purchase in 2028', down, today, now),
    ).rejects.toThrow(/Could not reach Gemini/);
  });

  it('uses what was changed on the card, and checks it again', async () => {
    const { db, checking, chase } = await setup();
    const [card] = await askTally(db, 'A', 'add $20', gemini({ tool: 'addEntry', amount: 20 }), today, now);
    const p = proposalOf(card);
    expect(p.ready).toBe(false);
    expect(p.missing).toBe('Pick money in or money out');
    expect(p.warnings).toContain('No date was given, so it’s set to today.');
    await expect(confirmTally(db, 'A', card!.requestId, {}, today)).rejects.toThrow(/money in or money out/);
    // Someone else's card can't be confirmed.
    await expect(confirmTally(db, 'B', card!.requestId, { kind: 'expense' }, today)).rejects.toThrow(/turned off|gone/);
    // A Plaid account is refused by the same check as the form.
    await expect(confirmTally(db, 'A', card!.requestId, { kind: 'expense', accountId: chase }, today)).rejects.toThrow(/not connected through Plaid/);
    await confirmTally(db, 'A', card!.requestId, { kind: 'expense', accountId: checking, date: '2026-12-01', description: 'Babysitter', amountCents: 2500 }, today);
    const [row] = await db.select().from(transactions).where(eq(transactions.source, 'manual'));
    expect(row).toMatchObject({ amountCents: -2500, date: '2026-12-01', name: 'Babysitter', accountId: checking });
  });

  it('won’t put a hand entry in a Plaid account, and points out a possible second copy', async () => {
    const { db, checking, bank } = await setup();
    await addManualTransaction(db, { kind: 'income', amountCents: 40000, date: '2026-11-19', description: 'Bonus', accountId: checking, categoryId: null });
    await bank('2026-11-01', -100, 'Coffee');
    const [card] = await askTally(db, 'A', 'x', gemini({ tool: 'addEntry', kind: 'income', amount: 400, date: 'Nov 20', account: 'Chase Freedom' }), today, now);
    const p = proposalOf(card);
    expect(p.form?.account?.selected).toBe(checking);
    expect(p.warnings.join(' ')).toMatch(/Chase Freedom is connected through Plaid/);
    expect(p.warnings.join(' ')).toMatch(/Already in Tally with the same amount: Bonus on Thu, Nov 19, 2026/);
  });

  it('edits an entry added by hand: asks which one when several fit, then shows before and after', async () => {
    const { db, checking } = await setup();
    const first = await addManualTransaction(db, { kind: 'income', amountCents: 40000, date: '2026-11-20', description: 'Bonus', accountId: checking, categoryId: null }, 'A');
    await addManualTransaction(db, { kind: 'income', amountCents: 40000, date: '2026-11-21', description: 'Gift', accountId: checking, categoryId: null }, 'A');
    const [card] = await askTally(db, 'A', 'change the $400 on Nov 20 to $450', gemini({ tool: 'editEntry', findAmount: 400, findDate: 'Nov 20', amount: 450 }), today, now);
    const p = proposalOf(card);
    expect(p.ready).toBe(false);
    expect(p.targets?.options.map((o) => o.label)).toEqual(['Bonus', 'Gift']);

    const picked = proposalOf(await refineTally(db, 'A', card!.requestId, { targets: [String(first)] }, today));
    expect(picked.lines).toContainEqual({ label: 'Amount', before: '$400.00', value: '$450.00' });
    await confirmTally(db, 'A', card!.requestId, { targets: [String(first)] }, today);
    expect((await db.select().from(transactions).where(eq(transactions.id, first)))[0]!.amountCents).toBe(45000);
    await undoTally(db, 'A', card!.requestId, today);
    expect((await db.select().from(transactions).where(eq(transactions.id, first)))[0]!.amountCents).toBe(40000);
  });

  it('deletes only entries added by hand, and Undo brings back the same row', async () => {
    const { db, checking, bank } = await setup();
    await bank('2026-12-01', -3500, 'Farmers Market');
    const [none] = await askTally(db, 'A', 'x', gemini({ tool: 'deleteEntry', findText: 'farmers market' }), today, now);
    expect(replyOf(none)).toMatch(/Only income and expenses added by hand/);

    const id = await addManualTransaction(db, { kind: 'expense', amountCents: 3500, date: '2026-12-03', description: 'Farmers market', accountId: checking, categoryId: null }, 'A');
    const [card] = await askTally(db, 'A', 'x', gemini({ tool: 'deleteEntry', findText: 'farmers market' }), today, now);
    const p = proposalOf(card);
    expect(p.danger).toBe(true);
    await confirmTally(db, 'A', card!.requestId, {}, today);
    expect(await db.select().from(transactions).where(eq(transactions.id, id))).toHaveLength(0);
    await undoTally(db, 'A', card!.requestId, today);
    expect((await db.select().from(transactions).where(eq(transactions.id, id)))[0]).toMatchObject({ name: 'Farmers market', createdBy: 'A', source: 'manual' });
  });
});

describe('Ask Tally: categories, rules and marks', () => {
  it('files every match in a month, less the ones unticked, and Undo puts them back', async () => {
    const { db, bank, cat } = await setup();
    const a = await bank('2026-11-03', -4000, 'Shell');
    const b = await bank('2026-11-17', -4200, 'Shell');
    const c = await bank('2026-12-01', -3900, 'Shell');
    const gas = cat('Gas');
    const [card] = await askTally(db, 'A', 'x', gemini({ tool: 'setCategory', findText: 'Shell', findPeriod: 'November', all: true, categoryId: gas?.id ?? 999999, category: 'Gas' }), today, now);
    const p = proposalOf(card);
    expect(p.title).toBe('File 2 transactions');
    expect(p.targets?.multiple).toBe(true);
    const target = p.form!.category!.selected!;
    await confirmTally(db, 'A', card!.requestId, { exclude: [String(b)] }, today);
    const byId = async (id: number) => (await db.select().from(transactions).where(eq(transactions.id, id)))[0]!;
    expect((await byId(a)).categoryId).toBe(target);
    expect((await byId(b)).categoryId).toBeNull();
    expect((await byId(c)).categoryId).toBeNull();
    await undoTally(db, 'A', card!.requestId, today);
    expect((await byId(a)).categoryId).toBeNull();
  });

  it('with “always”, saves a rule for the store, and Undo removes it', async () => {
    const { db, bank, cat } = await setup();
    const groceries = cat('Groceries');
    await bank('2026-11-03', -5000, 'Trader Joe');
    const other = await bank('2026-10-03', -6000, 'Trader Joe');
    const [card] = await askTally(db, 'A', 'x', gemini({ tool: 'setCategory', findText: 'Trader Joe', findDate: 'Nov 3', categoryId: groceries.id, remember: true }), today, now);
    expect(proposalOf(card).lines.map((l) => l.label)).toContain('Rule');
    const done = await confirmTally(db, 'A', card!.requestId, {}, today);
    expect(done.result).toMatch(/1 transaction more/);
    expect(await db.select().from(rules)).toHaveLength(1);
    await undoTally(db, 'A', card!.requestId, today);
    expect(await db.select().from(rules)).toHaveLength(0);
    expect((await db.select().from(transactions).where(eq(transactions.id, other)))[0]!.categoryId).toBeNull();
  });

  it('adds a rule and counts what it refiles', async () => {
    const { db, bank, cat } = await setup();
    await bank('2026-11-03', -5000, 'TRADER JOE S #123');
    await bank('2026-11-04', -5000, 'Trader Joe’s', { categoryId: cat('Groceries').id, categorizedBy: 'user' });
    const [card] = await askTally(db, 'A', 'x', gemini({ tool: 'addRule', match: 'trader joe', categoryId: cat('Groceries').id }), today, now);
    expect(proposalOf(card).lines).toContainEqual({ label: 'Past transactions refiled now', value: '1' });
    await confirmTally(db, 'A', card!.requestId, {}, today);
    expect(await db.select().from(rules)).toHaveLength(1);
    await undoTally(db, 'A', card!.requestId, today);
    expect(await db.select().from(rules)).toHaveLength(0);
  });

  it('marks a charge recurring and leaves another out of totals', async () => {
    const { db, bank } = await setup();
    const netflix = await bank('2026-11-20', -1599, 'Netflix');
    const transfer = await bank('2026-11-21', -500000, 'Online transfer');
    const [mark, leave] = await askTally(
      db,
      'A',
      'x',
      gemini({ tool: 'setFlags', findText: 'Netflix', recurring: true }, { tool: 'updateTransaction', findAmount: 5000, findText: 'transfer', excluded: true }),
      today,
      now,
    );
    expect(proposalOf(mark).lines).toContainEqual({ label: 'Marks', before: 'Neither', value: 'Recurring' });
    await confirmTally(db, 'A', mark!.requestId, {}, today);
    await confirmTally(db, 'A', leave!.requestId, {}, today);
    const byId = async (id: number) => (await db.select().from(transactions).where(eq(transactions.id, id)))[0]!;
    expect((await byId(netflix)).recurring).toBe(true);
    expect((await byId(transfer)).excluded).toBe(true);
    await undoTally(db, 'A', leave!.requestId, today);
    expect((await byId(transfer)).excluded).toBe(false);
    expect((await recentTally(db, 'A')).map((r) => [r.result, r.undone])).toEqual([
      ['Left out of totals: 1 transaction.', true],
      ['Marked 1 transaction.', false],
    ]);
  });

  it('says so when nothing matches', async () => {
    const { db } = await setup();
    const [card] = await askTally(db, 'A', 'x', gemini({ tool: 'setCategory', findText: 'Costco', findDate: 'Dec 2', category: 'Groceries' }), today, now);
    expect(replyOf(card)).toBe('I couldn\'t find Costco on Dec 2.');
    expect((await db.select().from(assistantRequests))[0]!.status).toBe('reply');
  });
});

describe('Ask Tally: recurring income and Upcoming', () => {
  it('adds recurring income once how often is picked', async () => {
    const { db } = await setup();
    const [card] = await askTally(db, 'A', 'x', gemini({ tool: 'addIncomeSource', name: 'Property 1 rent', amount: 2100, start: 'Jan 1' }), today, now);
    const p = proposalOf(card);
    expect(p.form).toMatchObject({ amountCents: 210000, date: '2027-01-01', description: 'Property 1 rent' });
    expect(p.missing).toBe('Pick how often it comes');
    await confirmTally(db, 'A', card!.requestId, { frequency: 'monthly' }, today);
    expect((await db.select().from(incomeSources))[0]).toMatchObject({ name: 'Property 1 rent', amountCents: 210000, frequency: 'monthly', startDate: '2027-01-01' });
  });

  it('keeps the old amount before a raise and Undo joins them again', async () => {
    const { db } = await setup();
    const id = await createIncomeSource(db, { name: 'My paycheck', amountCents: 400000, frequency: 'monthly', startDate: '2026-01-15', endDate: null, categoryId: null });
    const [card] = await askTally(db, 'A', 'x', gemini({ tool: 'editIncomeSource', source: 'paycheck', amount: 4800, effective: 'Jan 1' }), today, now);
    expect(proposalOf(card).lines).toContainEqual({ label: 'From Fri, Jan 15, 2027', before: '$4,000.00', value: '$4,800.00' });
    await confirmTally(db, 'A', card!.requestId, {}, today);
    const after = await db.select().from(incomeSources).orderBy(incomeSources.id);
    expect(after.map((s) => [s.amountCents, s.startDate, s.endDate])).toEqual([
      [400000, '2026-01-15', '2027-01-14'],
      [480000, '2027-01-15', null],
    ]);
    await undoTally(db, 'A', card!.requestId, today);
    const back = await db.select().from(incomeSources);
    expect(back.map((s) => [s.id, s.amountCents, s.endDate])).toEqual([[id, 400000, null]]);
  });

  it('pauses recurring income', async () => {
    const { db } = await setup();
    await createIncomeSource(db, { name: 'Property 2 rent', amountCents: 180000, frequency: 'monthly', startDate: '2026-01-01', endDate: null, categoryId: null });
    const [card] = await askTally(db, 'A', 'x', gemini({ tool: 'editIncomeSource', source: 'property 2', enabled: false }), today, now);
    expect(proposalOf(card).lines).toContainEqual({ label: 'Counted', before: 'On', value: 'Paused' });
    expect((await confirmTally(db, 'A', card!.requestId, {}, today)).result).toBe('Paused Property 2 rent.');
    expect((await db.select().from(incomeSources))[0]!.enabled).toBe(false);
  });

  it('stops expecting a cancelled subscription, and Undo expects it again', async () => {
    const { db, bank } = await setup();
    for (const date of ['2026-08-10', '2026-09-10', '2026-10-10', '2026-11-10']) await bank(date, -1799, 'Hulu', { recurring: true });
    const [card] = await askTally(db, 'A', 'I cancelled Hulu', gemini({ tool: 'stopUpcoming', name: 'Hulu' }), today, now);
    expect(proposalOf(card).lines[0]).toEqual({ label: 'Upcoming', value: 'Hulu' });
    await confirmTally(db, 'A', card!.requestId, {}, today);
    expect(await db.select().from(stoppedPredictions)).toHaveLength(1);
    await undoTally(db, 'A', card!.requestId, today);
    expect(await db.select().from(stoppedPredictions)).toHaveLength(0);
  });
});

describe('Ask Tally: daily limit', () => {
  it('stops asking Gemini after the limit, but still reads simple entries itself', async () => {
    const { db } = await setup();
    let calls = 0;
    const counting: Reader = async () => {
      calls++;
      return { actions: [{ tool: 'reply', reply: 'ok' }] };
    };
    await db.insert(assistantRequests).values(
      Array.from({ length: ASSISTANT_DAILY_LIMIT }, (_, i) => ({ userId: 'A', text: 't', via: 'gemini' as const, tool: 'reply', draft: {}, createdAt: new Date(now.getTime() - (i + 1) * 60_000) })),
    );
    await expect(askTally(db, 'A', 'I cancelled Hulu', counting, today, now)).rejects.toThrow(/in the last day/);
    expect(proposalOf((await askTally(db, 'A', 'spent $12 yesterday', counting, today, now))[0]).form?.amountCents).toBe(1200);
    expect(calls).toBe(0);
  });
});
