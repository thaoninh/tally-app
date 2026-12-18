import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { accounts, assistantRequests, categories, incomeSources, rules, stoppedPredictions, transactions, user } from '@/db/schema';
import { AiFailure } from './ai';
import { askTally, ASSISTANT_DAILY_LIMIT, confirmTally, recentTally, refineTally, undoTally, type Card, type Reader } from './assistant';
import { createIncomeSource } from './income';
import { addManualTransaction, CASH_CHOICE } from './manual-transactions';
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
    const { db, cat } = await setup();
    const [card] = await askTally(db, 'A', 'I need to enter an income of $400 for the date November 20', gemini({ tool: 'addEntry', kind: 'income', amount: 400, date: 'November 20' }), today, now);
    const p = proposalOf(card);
    expect(p.title).toBe('Add one-time income');
    // Nothing added by hand yet, so Cash (the form's default too, QA 2026-12-18 B7), not Rewards Checking by its type.
    expect(p.form).toMatchObject({ kind: 'income', amountCents: 40000, date: '2026-11-20', account: { selected: CASH_CHOICE }, category: { selected: cat('Paycheck', 'income').id } });
    expect(p.ready).toBe(true);
    expect(await db.select().from(transactions).where(eq(transactions.source, 'manual'))).toHaveLength(0);

    const done = await confirmTally(db, 'A', card!.requestId, {}, today);
    expect(done.result).toBe('Added income of $400.00 on Fri, Nov 20, 2026: Paycheck.');
    const [row] = await db.select().from(transactions).where(eq(transactions.source, 'manual'));
    expect(row).toMatchObject({ amountCents: 40000, date: '2026-11-20', createdBy: 'A', categoryId: cat('Paycheck', 'income').id });
    const [cash] = await db.select().from(accounts).where(eq(accounts.id, row!.accountId));
    expect(cash).toMatchObject({ name: 'Cash', mask: null });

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

  it('refuses an amount over $100,000,000 in plain words, and takes the limit itself (polish 2026-12-18 A1)', async () => {
    const { db, checking } = await setup();
    // Gemini's dollars past the limit are dropped, so the card reads the sentence's amount and refuses it.
    for (const reader of [null, gemini({ tool: 'addEntry', kind: 'expense', amount: 999_999_999_999, account: 'Rewards Checking' })]) {
      const [card] = await askTally(db, 'A', 'spent $999,999,999,999 on a boat yesterday', reader, today, now);
      const p = proposalOf(card);
      expect(p.form?.amountCents).toBe(999_999_999_999_00);
      expect(p).toMatchObject({ ready: false, missing: 'Amount must be $100,000,000 or less.' });
      await expect(confirmTally(db, 'A', card!.requestId, { accountId: checking }, today)).rejects.toThrow('Amount must be $100,000,000 or less.');
    }
    const [atLimit] = await askTally(db, 'A', 'x', gemini({ tool: 'addEntry', kind: 'income', amount: 100_000_000, date: 'Dec 1' }), today, now);
    expect(proposalOf(atLimit).form?.amountCents).toBe(100_000_000_00);
    await confirmTally(db, 'A', atLimit!.requestId, { accountId: checking }, today);
    const [row] = await db.select().from(transactions).where(eq(transactions.source, 'manual'));
    expect(row!.amountCents).toBe(100_000_000_00);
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
    await addManualTransaction(db, { kind: 'income', amountCents: 40000, date: '2026-11-20', description: 'Gift', accountId: checking, categoryId: null }, 'A');
    const [card] = await askTally(db, 'A', 'change the $400 on Nov 20 to $450', gemini({ tool: 'editEntry', findAmount: 400, findDate: 'Nov 20', amount: 450 }), today, now);
    const p = proposalOf(card);
    expect(p.ready).toBe(false);
    expect(p.targets?.options.map((o) => o.label).sort()).toEqual(['Bonus', 'Gift']);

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

describe('Ask Tally: deleting the entry named, exactly (QA 2026-12-18)', () => {
  /** Eight hand entries sharing a word with the one named, added before and after it. */
  async function crowd() {
    const s = await setup();
    const add = (description: string, date: string, amountCents = 2500) =>
      addManualTransaction(s.db, { kind: 'expense', amountCents, date, description, accountId: s.checking, categoryId: null }, 'A');
    const loose: number[] = [];
    for (const [i, name] of ['Market run', 'Farmers market snacks', 'Market parking', 'Supermarket', 'Market tips', 'Market coffee', 'Flea market', 'Market lunch'].entries()) {
      loose.push(await add(name, `2026-11-${String(10 + i).padStart(2, '0')}`));
    }
    const id = await add('Farmers market', '2026-11-02', 3500);
    return { ...s, id, loose };
  }

  it('picks the exact name among eight loose matches, and Undo still brings it back', async () => {
    const { db, id } = await crowd();
    const [card] = await askTally(db, 'A', 'delete the farmers market entry', gemini({ tool: 'deleteEntry', findText: 'farmers market' }), today, now);
    const p = proposalOf(card);
    expect(p.ready).toBe(true);
    expect(p.targets).toBeUndefined();
    expect(p.warnings).toEqual([]);
    expect(p.lines[0]).toEqual({ label: 'Entry', value: 'Farmers market' });
    await confirmTally(db, 'A', card!.requestId, {}, today);
    expect(await db.select().from(transactions).where(eq(transactions.id, id))).toHaveLength(0);
    expect(await db.select().from(transactions).where(eq(transactions.source, 'manual'))).toHaveLength(8);
    expect(await undoTally(db, 'A', card!.requestId, today)).toBe('Brought the entry back.');
    expect((await db.select().from(transactions).where(eq(transactions.id, id)))[0]).toMatchObject({ name: 'Farmers market', amountCents: -3500 });
  });

  it('offers only the exact matches when several have the name, never the loose ones', async () => {
    const { db, checking, id } = await crowd();
    const twin = await addManualTransaction(db, { kind: 'expense', amountCents: 4000, date: '2026-11-25', description: 'Farmers Market', accountId: checking, categoryId: null }, 'A');
    const [card] = await askTally(db, 'A', 'x', gemini({ tool: 'deleteEntry', findText: 'Farmers market' }), today, now);
    const p = proposalOf(card);
    expect(p.ready).toBe(false);
    expect(p.targets?.options.map((o) => o.key).sort()).toEqual([String(id), String(twin)].sort());
    // A pick that wasn't offered (a loose match) is refused.
    await expect(confirmTally(db, 'A', card!.requestId, { targets: [String((await crowdIds(db))[0])] }, today)).rejects.toThrow(/Pick which entry/);
    // The exact amount narrows it to one.
    const [byAmount] = await askTally(db, 'A', 'x', gemini({ tool: 'deleteEntry', findText: 'Farmers market', findAmount: 35 }), today, now);
    expect(proposalOf(byAmount).lines[0]).toEqual({ label: 'Entry', value: 'Farmers market' });
    // So does the exact date.
    const [byDate] = await askTally(db, 'A', 'x', gemini({ tool: 'deleteEntry', findText: 'Farmers market', findDate: 'Nov 25' }), today, now);
    expect(proposalOf(byDate).lines.find((l) => l.label === 'Amount')?.value).toBe('-$40.00');
  });

  it('says so when nothing has that name, and labels the close ones as not exact', async () => {
    const { db, loose } = await crowd();
    const [card] = await askTally(db, 'A', 'x', gemini({ tool: 'deleteEntry', findText: 'market' }), today, now);
    const p = proposalOf(card);
    expect(p.ready).toBe(false);
    expect(p.warnings[0]).toBe('I couldn\'t find an entry called “market”. These are close, but not an exact match: pick one only if it’s the one you meant.');
    expect(p.targets?.options.length).toBeGreaterThan(0);
    expect(p.targets?.options.every((o) => o.detail.startsWith('Not an exact match · '))).toBe(true);
    expect(p.targets?.selected).toEqual([]);
    // Even a single close match isn't chosen for the person.
    const [one] = await askTally(db, 'A', 'x', gemini({ tool: 'deleteEntry', findText: 'supermarket store' }), today, now);
    expect(proposalOf(one).ready).toBe(false);
    expect(proposalOf(one).targets?.options.map((o) => o.label)).toEqual(['Supermarket']);
    // Picking one is allowed, and the card still says it wasn't an exact match.
    const picked = proposalOf(await refineTally(db, 'A', one!.requestId, { targets: [String(loose[3])] }, today));
    expect(picked.ready).toBe(true);
    expect(picked.warnings[0]).toMatch(/^Not an exact match for “supermarket store”/);
  });

  it('fails honestly when Gemini is busy: nothing deleted, nothing guessed, the sentence can be sent again', async () => {
    const { db } = await crowd();
    const busy: Reader = async () => {
      throw new AiFailure('Gemini had a problem (503: This model is currently experiencing high demand.). Try again in a few minutes.', 'busy');
    };
    const before = await db.select().from(transactions);
    await expect(askTally(db, 'A', 'delete the farmers market entry and the market run one', busy, today, now)).rejects.toThrow(
      'Gemini is busy right now, so nothing was changed. Your words are still in the box: tap Try again in a minute.',
    );
    expect(await db.select().from(transactions)).toEqual(before);
    expect(await db.select().from(assistantRequests)).toEqual([]);
  });

  it('reads a plain “delete <name>” without Gemini, still exactly', async () => {
    const { db, id } = await crowd();
    const busy: Reader = async () => {
      throw new AiFailure('Gemini took too long to answer. Try again in a moment.', 'slow');
    };
    for (const reader of [null, busy]) {
      const [card] = await askTally(db, 'A', 'Delete the Farmers market entry', reader, today, now);
      const p = proposalOf(card);
      expect(p.title).toBe('Delete an entry you added');
      expect(p.lines[0]).toEqual({ label: 'Entry', value: 'Farmers market' });
      expect(p.ready).toBe(true);
    }
    expect(await db.select().from(transactions).where(eq(transactions.id, id))).toHaveLength(1);
  });
});

async function crowdIds(db: Awaited<ReturnType<typeof setup>>['db']) {
  const rows = await db.select().from(transactions).where(eq(transactions.name, 'Market run'));
  return rows.map((r) => r.id);
}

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

  it('refuses recurring income over $100,000,000 (polish 2026-12-18 A1)', async () => {
    const { db } = await setup();
    const [card] = await askTally(db, 'A', 'add rent of $100,000,000.01 monthly', gemini({ tool: 'addIncomeSource', name: 'Rent', frequency: 'monthly', start: 'Jan 1' }), today, now);
    expect(proposalOf(card)).toMatchObject({ ready: false, missing: 'Enter the amount of each deposit' });
    await expect(confirmTally(db, 'A', card!.requestId, { amountCents: 100_000_000_01 }, today)).rejects.toThrow('Amount must be $100,000,000 or less.');
    expect(await db.select().from(incomeSources)).toHaveLength(0);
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
