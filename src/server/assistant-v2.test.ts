import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { accounts, bugReports, categories, holdingOverrides, holdings, homeDetails, manualHoldings, securities, transactions, user, watchlist } from '@/db/schema';
import { askTally, confirmTally, undoTally, type Card, type Reader } from './assistant';
import { pickOne } from './assistant/shared';
import { getPlan } from './forecast';
import { createMortgage, listMortgages } from './loans';
import { setFeatures } from './mutations';
import { testDb } from './test-db';

// These features can only be on once a Gemini key is set up; the tests fake every Gemini answer.
beforeEach(() => vi.stubEnv('GEMINI_API_KEY', 'test-key'));
afterEach(() => vi.unstubAllEnvs());

// A Friday.
const today = '2026-12-04';
const now = new Date('2026-12-04T18:00:00Z');

const gemini =
  (...actions: Record<string, unknown>[]): Reader =>
  async () => ({ actions });

const loan = {
  name: 'Home mortgage',
  lender: 'Chase',
  ratePercent: 6,
  paymentCents: 179865,
  escrowCents: 45000,
  paymentDay: 1,
  balanceCents: 30_000_000,
  balanceDate: '2026-01-15',
  propertyId: null as number | null,
};

async function setup(features: string[] = ['assistant', 'forecast', 'investmentWatch', 'bugReports']) {
  const db = await testDb();
  await db.insert(user).values({ id: 'A', name: 'Alex Salyan', email: 'a@x.test' });
  await setFeatures(db, 'A', features as never);
  return db;
}

const proposalOf = (card: Card | undefined) => {
  if (!card || !('proposal' in card)) throw new Error(`Expected a card to confirm, got ${JSON.stringify(card)}`);
  return card.proposal;
};
const replyOf = (card: Card | undefined) => {
  if (!card || !('reply' in card)) throw new Error(`Expected a reply, got ${JSON.stringify(card)}`);
  return card.reply.text;
};

/** Asks, confirms the one card, and returns its request id. */
async function askAndConfirm(db: Awaited<ReturnType<typeof setup>>, action: Record<string, unknown>, choices = {}) {
  const [card] = await askTally(db, 'A', 'request', gemini(action), today, now);
  proposalOf(card);
  const done = await confirmTally(db, 'A', card!.requestId, choices, today);
  return { id: card!.requestId, done };
}

describe('Ask Tally v2: mortgage', () => {
  it('changes only the balance named, as of the date given, and Undo puts it back', async () => {
    const db = await setup();
    await createMortgage(db, loan);
    const [card] = await askTally(db, 'A', 'Home mortgage balance is $412,300 as of Dec 1', gemini({ tool: 'editMortgage', mortgage: 'home mortgage', balance: 412300, date: 'Dec 1' }), today, now);
    const p = proposalOf(card);
    expect(p.lines).toContainEqual({ label: 'Balance', before: '$300,000.00 on Thu, Jan 15, 2026', value: '$412,300.00 on Tue, Dec 1, 2026' });
    expect(p.lines.map((l) => l.label)).not.toContain('Rate');

    await confirmTally(db, 'A', card!.requestId, {}, today);
    let [m] = await listMortgages(db, today);
    expect(m).toMatchObject({ statementBalanceCents: 41_230_000, statementDate: '2026-12-01', ratePercent: 6, escrowCents: 45000, lender: 'Chase' });

    expect(await undoTally(db, 'A', card!.requestId, today)).toBe('Put the mortgage back as it was.');
    [m] = await listMortgages(db, today);
    expect(m).toMatchObject({ statementBalanceCents: 30_000_000, statementDate: '2026-01-15' });
  });

  it('asks which mortgage when there are two, and says what it can change when nothing is named', async () => {
    const db = await setup();
    await createMortgage(db, loan);
    await createMortgage(db, { ...loan, name: 'Rental mortgage' });
    const [card] = await askTally(db, 'A', 'rate is now 5.9%', gemini({ tool: 'editMortgage', rate: 5.9 }), today, now);
    const p = proposalOf(card);
    expect(p).toMatchObject({ ready: false, missing: 'Pick which mortgage' });
    expect(p.targets!.options).toHaveLength(2);

    const [none] = await askTally(db, 'A', 'update the home mortgage', gemini({ tool: 'editMortgage', mortgage: 'home' }), today, now);
    expect(replyOf(none)).toMatch(/Say what to change/);
  });
});

async function brokerage(db: Awaited<ReturnType<typeof setup>>) {
  const [acct, k401] = await db
    .insert(accounts)
    .values([
      { plaidAccountId: 'b1', name: 'Individual', institutionName: 'Fidelity', type: 'investment', balanceCents: 1_000_000 },
      { plaidAccountId: 'b2', name: 'Alex 401(K)', institutionName: 'Fidelity', type: 'retirement', balanceCents: 2_000_000 },
    ])
    .returning({ id: accounts.id });
  const [ant] = await db.insert(securities).values({ plaidSecurityId: 's-ant', ticker: 'ANT', name: 'Anthropic', type: 'equity' }).returning({ id: securities.id });
  await db.insert(holdings).values({ accountId: acct!.id, securityId: ant!.id, quantity: 100, price: 50, valueCents: 500_000, costBasisCents: 300_000 });
  return { acct: acct!.id, k401: k401!.id, ant: ant!.id };
}

describe('Ask Tally v2: holdings and cost basis', () => {
  it('corrects a brokerage holding’s shares and cost per share, and Undo clears the correction', async () => {
    const db = await setup();
    const { acct, ant } = await brokerage(db);
    const [card] = await askTally(db, 'A', 'I have 120 shares of ANT, cost $40 each', gemini({ tool: 'setHolding', holding: 'ANT', shares: 120, costPerShare: 40 }), today, now);
    const p = proposalOf(card);
    expect(p.lines).toContainEqual({ label: 'Shares', before: '100', value: '120' });
    expect(p.lines).toContainEqual({ label: 'Cost basis', before: '$3,000.00', value: '$4,800.00' });
    expect(p.warnings.join(' ')).toMatch(/cash row/);

    await confirmTally(db, 'A', card!.requestId, {}, today);
    const [o] = await db.select().from(holdingOverrides);
    expect(o).toMatchObject({ accountId: acct, securityId: ant, quantity: 120, costBasisCents: 480_000 });
    await undoTally(db, 'A', card!.requestId, today);
    expect(await db.select().from(holdingOverrides)).toHaveLength(0);
  });

  it('reads the shares from the sentence when Gemini leaves them out, and otherwise asks before which holding', async () => {
    const db = await setup();
    await brokerage(db);
    const [filled] = await askTally(db, 'A', 'I have 120 shares of ANT', gemini({ tool: 'setHolding', holding: 'ANT' }), today, now);
    expect(proposalOf(filled).lines).toContainEqual({ label: 'Shares', before: '100', value: '120' });
    const [asked] = await askTally(db, 'A', 'fix my ANT', gemini({ tool: 'setHolding', holding: 'ANT' }), today, now);
    expect(replyOf(asked)).toMatch(/Say the shares you own/);
  });

  it('adds a holding by hand as a share of the 401(k), and Undo removes it', async () => {
    const db = await setup();
    const { k401 } = await brokerage(db);
    const [card] = await askTally(db, 'A', 'add VTSAX at 60% of the 401k', gemini({ tool: 'addHolding', holding: 'VTSAX', percent: 60, account: '401k' }), today, now);
    const p = proposalOf(card);
    expect(p.lines).toContainEqual({ label: 'Account', value: 'Alex 401(K)' });
    expect(p.lines).toContainEqual({ label: 'Share of account', value: '60% · about $12,000.00' });

    await confirmTally(db, 'A', card!.requestId, {}, today);
    expect(await db.select().from(manualHoldings)).toEqual([expect.objectContaining({ accountId: k401, ticker: 'VTSAX', percent: 60 })]);
    expect(await undoTally(db, 'A', card!.requestId, today)).toBe('Removed the holding.');
    expect(await db.select().from(manualHoldings)).toHaveLength(0);
  });

  it('won’t add a holding by hand to an account the brokerage reports holdings for, since Investments wouldn’t show it', async () => {
    const db = await setup();
    await brokerage(db);
    const [named] = await askTally(db, 'A', 'add FXAIX to Individual as 40%', gemini({ tool: 'addHolding', holding: 'FXAIX', percent: 40, account: 'Individual' }), today, now);
    expect(replyOf(named)).toMatch(/Individual's holdings come from Fidelity/);
    // With no account named, only the 401(k) (no brokerage holdings) is offered, so it is picked.
    const [unnamed] = await askTally(db, 'A', 'add FXAIX as 40%', gemini({ tool: 'addHolding', holding: 'FXAIX', percent: 40 }), today, now);
    expect(proposalOf(unnamed).lines).toContainEqual({ label: 'Account', value: 'Alex 401(K)' });
  });

  it('saves what was put into an account, and Undo clears it', async () => {
    const db = await setup();
    const { k401 } = await brokerage(db);
    const { id } = await askAndConfirm(db, { tool: 'setCostBasis', account: '401k', costTotal: 15000 });
    let [a] = await db.select().from(accounts).where(eq(accounts.id, k401));
    expect(a!.costBasisCents).toBe(1_500_000);
    await undoTally(db, 'A', id, today);
    [a] = await db.select().from(accounts).where(eq(accounts.id, k401));
    expect(a!.costBasisCents).toBeNull();
  });
});

describe('Ask Tally v2: home value', () => {
  it('counts the value asked for, warns when it is missing, and Undo goes back', async () => {
    const db = await setup();
    const loanId = await createMortgage(db, { ...loan, homeValueCents: 50_000_000 });
    const [m] = await listMortgages(db, today);
    const homeId = m!.home!.accountId;
    await db.update(homeDetails).set({ countyValueCents: 45_000_000, valueSource: 'manual' }).where(eq(homeDetails.accountId, homeId));
    void loanId;

    const [card] = await askTally(db, 'A', 'use the county value for the home', gemini({ tool: 'chooseHomeValue', home: 'home mortgage', valueSource: 'county' }), today, now);
    expect(proposalOf(card).lines).toContainEqual({ label: 'Counts in net worth', before: 'Your own value · $500,000.00', value: 'County value · $450,000.00' });
    await confirmTally(db, 'A', card!.requestId, {}, today);
    expect((await db.select().from(homeDetails))[0]!.valueSource).toBe('county');
    await undoTally(db, 'A', card!.requestId, today);
    expect((await db.select().from(homeDetails))[0]!.valueSource).toBe('manual');

    const [rc] = await askTally(db, 'A', 'use the rentcast value', gemini({ tool: 'chooseHomeValue', valueSource: 'rentcast' }), today, now);
    expect(proposalOf(rc).warnings.join(' ')).toMatch(/no rentcast estimate/);
  });
});

describe('Ask Tally v2: Forecast plan', () => {
  it('adds a car purchase and a raise; Undo removes only those', async () => {
    const db = await setup();
    const [card] = await askTally(
      db,
      'A',
      'add a $40k car purchase in 2028 and assume 4% raises',
      gemini({ tool: 'editForecast', eventLabel: 'Car purchase', eventKind: 'once', kind: 'expense', amount: 40000, eventYear: 2028, raisePct: 4 }),
      today,
      now,
    );
    const p = proposalOf(card);
    expect(p.lines).toEqual([
      { label: 'Yearly raise', before: '3% a year', value: '4% a year' },
      { label: 'Add event', value: 'Car purchase: -$40,000.00 in 2028' },
    ]);
    await confirmTally(db, 'A', card!.requestId, {}, today);
    let plan = await getPlan(db);
    expect(plan.raisePct).toBe(4);
    expect(plan.events).toEqual([expect.objectContaining({ label: 'Car purchase', year: 2028, kind: 'once', amountCents: -4_000_000, endYear: null })]);

    await undoTally(db, 'A', card!.requestId, today);
    plan = await getPlan(db);
    expect(plan.raisePct).toBe(3);
    expect(plan.events).toEqual([]);
  });

  it('is not offered, and is refused, while Forecast is off', async () => {
    const db = await setup(['assistant']);
    let prompt = '';
    const reader: Reader = async (p) => {
      prompt = p;
      return { actions: [{ tool: 'editForecast', raisePct: 4 }] };
    };
    const [card] = await askTally(db, 'A', 'assume 4% raises', reader, today, now);
    expect(prompt).not.toContain('- editForecast:');
    expect(prompt).not.toContain('- watchSymbol / unwatchSymbol:');
    expect(prompt).toContain('- editMortgage:');
    expect(replyOf(card)).toBe('Forecast is turned off. Turn it on in Settings → Features first.');
  });
});

describe('Ask Tally v2: categories and properties', () => {
  it('adds a category, and Undo removes it while nothing is filed under it', async () => {
    const db = await setup();
    const [card] = await askTally(db, 'A', 'add a Pet care category', gemini({ tool: 'addCategory', name: 'Pet care', kind: 'expense', area: 'personal', emoji: '🐶' }), today, now);
    expect(proposalOf(card).lines).toEqual([
      { label: 'Name', value: '🐶 Pet care' },
      { label: 'Kind', value: 'Spending' },
      { label: 'Section', value: 'Personal' },
    ]);
    await confirmTally(db, 'A', card!.requestId, {}, today);
    const [pet] = await db.select().from(categories).where(eq(categories.name, 'Pet care'));
    expect(pet).toMatchObject({ kind: 'expense', area: 'personal', emoji: '🐶', parentId: null });
    await undoTally(db, 'A', card!.requestId, today);
    expect(await db.select().from(categories).where(eq(categories.name, 'Pet care'))).toHaveLength(0);

    const [again] = await askTally(db, 'A', 'add a Groceries category', gemini({ tool: 'addCategory', name: 'groceries' }), today, now);
    expect(replyOf(again)).toBe('There is already a category called Groceries.');
  });

  it('adds a property with its types; once something is filed under it, Undo refuses', async () => {
    const db = await setup();
    const { id } = await askAndConfirm(db, { tool: 'addProperty', name: 'Elm St' });
    const [elm] = await db.select().from(categories).where(eq(categories.name, 'Elm St'));
    const types = await db.select().from(categories).where(eq(categories.parentId, elm!.id));
    expect(types.length).toBeGreaterThan(3);
    const [acct] = await db.insert(accounts).values({ name: 'Cash', type: 'other' }).returning({ id: accounts.id });
    await db.insert(transactions).values({ accountId: acct!.id, date: today, amountCents: -1000, name: 'Repair', categoryId: types[0]!.id, source: 'manual' });
    await expect(undoTally(db, 'A', id, today)).rejects.toThrow(/Transactions are filed under Elm St/);
  });

  it('renames a property and puts the name back on Undo', async () => {
    const db = await setup();
    // The starter categories come with a "Property 1".
    const [card] = await askTally(db, 'A', 'rename Property 1 to Elm St', gemini({ tool: 'renameCategory', category: 'Property 1', name: 'Elm St' }), today, now);
    expect(proposalOf(card)).toMatchObject({ title: 'Rename a property', lines: [{ label: 'Name', before: 'Property 1', value: 'Elm St' }] });
    await confirmTally(db, 'A', card!.requestId, {}, today);
    expect(await db.select().from(categories).where(eq(categories.name, 'Elm St'))).toHaveLength(1);
    expect(await undoTally(db, 'A', card!.requestId, today)).toBe('Put back Property 1.');
    expect(await db.select().from(categories).where(eq(categories.name, 'Property 1'))).toHaveLength(1);
  });
});

describe('Ask Tally v2: accounts', () => {
  it('nicknames an account, hides another, and Undo restores each', async () => {
    const db = await setup();
    const [chase, savings] = await db
      .insert(accounts)
      .values([
        { plaidAccountId: 'c1', name: 'Freedom Unlimited', institutionName: 'Chase', mask: '4321', type: 'credit_card' },
        { plaidAccountId: 's1', name: 'Old Savings', institutionName: 'Capital One', type: 'savings' },
      ])
      .returning({ id: accounts.id });
    const nick = await askAndConfirm(db, { tool: 'editAccount', account: 'Chase card', nickname: 'Alex’s Visa' });
    const hide = await askAndConfirm(db, { tool: 'editAccount', account: 'old savings', hidden: true });
    const read = async (id: number) => (await db.select().from(accounts).where(eq(accounts.id, id)))[0]!;
    expect(await read(chase!.id)).toMatchObject({ nickname: 'Alex’s Visa' });
    expect(await read(savings!.id)).toMatchObject({ hidden: true });
    await undoTally(db, 'A', nick.id, today);
    await undoTally(db, 'A', hide.id, today);
    expect(await read(chase!.id)).toMatchObject({ nickname: null });
    expect(await read(savings!.id)).toMatchObject({ hidden: false });
  });

  it('adds a card entered by hand, and Undo removes it while it has no transactions', async () => {
    const db = await setup();
    const [card] = await askTally(db, 'A', 'add a Discover card ending 9876', gemini({ tool: 'addAccount', name: 'Discover it', institution: 'Discover', mask: '9876', accountType: 'credit_card' }), today, now);
    expect(proposalOf(card).lines).toContainEqual({ label: 'Type', value: 'Credit card' });
    await confirmTally(db, 'A', card!.requestId, {}, today);
    expect(await db.select().from(accounts).where(eq(accounts.name, 'Discover it'))).toEqual([expect.objectContaining({ mask: '9876', type: 'credit_card', plaidAccountId: null })]);
    await undoTally(db, 'A', card!.requestId, today);
    expect(await db.select().from(accounts).where(eq(accounts.name, 'Discover it'))).toHaveLength(0);
  });
});

describe('Ask Tally v2: watchlist and bug reports', () => {
  it('stops watching a ticker, and Undo puts it back without asking for a price', async () => {
    const db = await setup();
    await db.insert(watchlist).values({ userId: 'A', symbol: 'TSLA', name: 'Tesla' });
    const [already] = await askTally(db, 'A', 'watch TSLA', gemini({ tool: 'watchSymbol', symbol: 'tsla' }), today, now);
    expect(replyOf(already)).toBe('TSLA is already on your watchlist.');
    const { id } = await askAndConfirm(db, { tool: 'unwatchSymbol', symbol: 'TSLA' });
    expect(await db.select().from(watchlist)).toHaveLength(0);
    await undoTally(db, 'A', id, today);
    expect(await db.select().from(watchlist)).toEqual([expect.objectContaining({ symbol: 'TSLA', name: 'Tesla' })]);
  });

  it('sends a bug report in the person’s words, and Undo takes it back', async () => {
    const db = await setup();
    const { id, done } = await askAndConfirm(db, { tool: 'reportBug', description: 'The Income tab shows the wrong total' });
    expect(done.result).toMatch(/^Sent bug report #\d+\.$/);
    expect(await db.select().from(bugReports)).toEqual([expect.objectContaining({ reporterId: 'A', description: 'The Income tab shows the wrong total' })]);
    await undoTally(db, 'A', id, today);
    expect(await db.select().from(bugReports)).toHaveLength(0);
  });
});

describe('Ask Tally v2: choosing', () => {
  it('lists every account to pick from, not just the first 8', () => {
    const accounts = Array.from({ length: 12 }, (_, i) => ({ id: i + 1, name: `Account ${i + 1}` }));
    const { picked, targets } = pickOne(accounts, {}, (a) => String(a.id), (a) => ({ label: a.name, detail: '' }));
    expect(picked).toBeUndefined();
    expect(targets?.options.map((o) => o.label)).toContain('Account 12');
  });
});

