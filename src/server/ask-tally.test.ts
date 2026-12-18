import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { accounts, assistantRequests, categories, transactions, user } from '@/db/schema';
import { pageOf } from '@/lib/agent/pages';
import type { Panel } from '@/lib/agent/panels';
import { money } from '@/lib/format';
import { netWorthOf } from '@/lib/net-worth';
import { monthPeriod, yearPeriod } from '@/lib/periods';
import { summarize } from '@/lib/summary';
import { AiFailure } from './ai';
import { confirmTally, undoTally, type Card, type Reader } from './assistant';
import { GUESSED, type AgentDeps } from './agent';
import { askAnything } from './agent/ask';
import type { AgentModel, Part, Turn } from './agent/gemini';
import { flows, listAccounts } from './data';
import { setFeatures } from './mutations';
import type { QuoteSource } from './quotes';
import { testDb } from './test-db';

/**
 * Ask Tally and the Tally agent as one assistant (QA 2026-12-17): a question gets the agent's answer
 * from the pages' own functions, a change gets Ask Tally's cards. No Gemini here: the built-in path.
 */

// These features can only be on once a Gemini key is set up.
beforeEach(() => vi.stubEnv('GEMINI_API_KEY', 'test-key'));
afterEach(() => vi.unstubAllEnvs());

const today = '2026-12-17';
const now = new Date('2026-12-17T18:00:00Z');
const noQuotes: QuoteSource = async () => null;
const builtIn: AgentDeps = { model: null, reader: null, quotes: noQuotes, today, now };

async function setup(features = ['assistant']) {
  const db = await testDb();
  await db.insert(user).values([
    { id: 'A', name: 'Pat Doe', email: 'a@x.test' },
    { id: 'B', name: 'Sam', email: 'b@x.test' },
  ]);
  await setFeatures(db, 'A', features);
  const [card, checking] = await db
    .insert(accounts)
    .values([
      { plaidAccountId: 'p1', name: 'Chase Freedom', type: 'credit_card', institutionName: 'Chase', balanceCents: -123_456 },
      { plaidAccountId: 'p2', name: 'Checking', type: 'checking', institutionName: 'Chase', balanceCents: 1_250_075 },
      // Hidden accounts don't count toward net worth, on Home or here.
      { plaidAccountId: 'p3', name: 'Old savings', type: 'savings', institutionName: 'Chase', balanceCents: 99_999, hidden: true },
    ])
    .returning({ id: accounts.id });
  const cats = await db.select().from(categories);
  const cat = (name: string, kind = 'expense') => cats.find((c) => c.name === name && c.kind === kind)!.id;
  const bank = (accountId: number, date: string, amountCents: number, name: string, categoryId: number | null) =>
    db.insert(transactions).values({ accountId, date, amountCents, name, merchant: name, plaidTransactionId: `${name}-${date}-${amountCents}`, categoryId }).returning({ id: transactions.id });
  // November: not December's spending.
  await bank(card!.id, '2026-11-28', -40_000, 'United Airlines', cat('Travel'));
  // December so far.
  await bank(card!.id, '2026-12-02', -18_532, 'Costco', null);
  await bank(card!.id, '2026-12-09', -6_250, 'Trader Joe', cat('Groceries'));
  await bank(card!.id, '2026-12-15', -2_199, 'Netflix', cat('Subscriptions'));
  await bank(checking!.id, '2026-12-15', 500_000, 'Payroll', cat('Paycheck', 'income'));
  // A card payment moves money between accounts: not spending.
  await bank(checking!.id, '2026-12-10', -30_000, 'Card payment', cat('Credit card payment', 'transfer'));
  return { db, cat, checking: checking!.id };
}

const panelOf = <T extends Panel['type']>(panels: Panel[], type: T) => panels.find((p) => p.type === type) as Extract<Panel, { type: T }> | undefined;
const proposalOf = (card: Card | undefined) => {
  if (!card || !('proposal' in card)) throw new Error(`Expected a card to confirm, got ${JSON.stringify(card)}`);
  return card.proposal;
};

describe('Ask Tally answers questions without Gemini', () => {
  it('“What’s my net worth?”: Home’s net worth, from account balances, with its panel', async () => {
    const { db } = await setup();
    const r = await askAnything(db, 'A', 'What’s my net worth?', builtIn);
    const t = netWorthOf(await listAccounts(db));
    expect(t.netWorthCents).toBe(1_126_619);
    expect(r.cards).toEqual([]);
    expect(r.answer!.text).toContain(
      `Assets ${money(t.assetsCents)} (cash) − liabilities ${money(-t.debtsCents)} (credit cards) = net worth ${money(t.netWorthCents)}, as of Dec 17, 2026, from your account balances.`,
    );
    expect(r.answer!.text).not.toMatch(/only make changes/i);
    expect(panelOf(r.answer!.panels, 'networth')).toMatchObject({ href: '/accounts', netWorthCents: t.netWorthCents });
    expect(r.answer).toMatchObject({ via: 'built-in', note: 'Gemini isn’t set up, so this is the short version.' });
  });

  it('“How much did I spend in December?”: Cash flow’s number for December so far, saying the days', async () => {
    const { db } = await setup();
    const r = await askAnything(db, 'A', 'How much did I spend in December?', builtIn);
    const period = monthPeriod('2026-12');
    const s = summarize(await flows(db, period.from, period.to));
    expect(s.spending).toBe(18_532 + 6_250 + 2_199);
    expect(r.answer!.text).toMatch(new RegExp(`^December 2026 so far \\(Dec 1–17\\): spent \\${money(s.spending)} and brought in \\${money(s.income)}, from Cash flow`));
    expect(panelOf(r.answer!.panels, 'cashflow')).toMatchObject({ href: '/cash-flow?m=2026-12', spendingCents: s.spending, incomeCents: s.income, label: 'December 2026 so far' });
  });

  it('“How much did I spend this year?” / “income this year”: Cash flow’s year to date, not this month', async () => {
    const { db } = await setup();
    const year = yearPeriod(2026);
    const s = summarize(await flows(db, year.from, year.to));
    // The seed has November spending too, so the year differs from December alone.
    const dec = summarize(await flows(db, monthPeriod('2026-12').from, monthPeriod('2026-12').to));
    expect(s.spending).toBeGreaterThan(dec.spending);
    const spent = await askAnything(db, 'A', 'How much did I spend this year?', builtIn);
    expect(spent.answer!.text).toMatch(new RegExp(`^2026 so far \\(Jan 1–Dec 17\\): spent \\${money(s.spending)} and brought in \\${money(s.income)}, from Cash flow`));
    expect(panelOf(spent.answer!.panels, 'cashflow')).toMatchObject({ href: '/cash-flow?y=2026', spendingCents: s.spending });
    const income = await askAnything(db, 'A', 'What is my income this year?', builtIn);
    expect(income.answer!.text).toContain(`So far in 2026 (Jan 1–Dec 17) ${money(s.income)} came in`);
  });

  it('only links to pages that exist', async () => {
    const { db } = await setup(['assistant', 'forecast']);
    for (const q of ['What’s my net worth?', 'How much did I spend last month?', 'What bills are coming up?', 'How is my income?', 'Show my Costco charges', 'Am I on track?', 'Are my banks connected?', 'mortgage?']) {
      const r = await askAnything(db, 'A', q, builtIn);
      for (const p of r.answer!.panels) expect(pageOf(p.href), `${q}: ${p.href}`).toBeDefined();
    }
  });

  it('says it guessed when it can’t place the words', async () => {
    const { db } = await setup();
    const r = await askAnything(db, 'A', 'hello', builtIn);
    expect(r.answer!.text.startsWith(GUESSED)).toBe(true);
  });

  it('leaves out a part of Tally that is turned off', async () => {
    const { db } = await setup(['assistant']);
    const r = await askAnything(db, 'A', 'Am I on track for next year?', builtIn);
    expect(r.answer!.text).toBe('Forecast is turned off. Turn it on in Settings → Features to ask about it.');
    expect(r.answer!.panels).toEqual([]);
  });

  it('works with only the Tally agent on, and not with neither', async () => {
    const { db } = await setup(['agent']);
    expect((await askAnything(db, 'A', 'net worth', builtIn)).answer).not.toBeNull();
    await expect(askAnything(db, 'B', 'net worth', builtIn)).rejects.toThrow(/Ask Tally is turned off/);
  });

  it('keeps each answered question, so Gemini’s answers count toward the daily limit', async () => {
    const { db } = await setup();
    await askAnything(db, 'A', 'net worth', builtIn);
    const rows = await db.select().from(assistantRequests);
    expect(rows.map((r) => [r.tool, r.status, r.via])).toEqual([['reply', 'reply', 'built-in']]);
  });
});

describe('Ask Tally still makes changes with cards to confirm', () => {
  it('a change gets its card, nothing changes until Confirm, and Undo puts it back', async () => {
    const { db } = await setup();
    const before = (await db.select().from(transactions)).length;
    const r = await askAnything(db, 'A', 'Income of $400 on Nov 20', builtIn);
    expect(r.answer).toBeNull();
    const p = proposalOf(r.cards[0]);
    expect(p.title).toBe('Add one-time income');
    expect(await db.select().from(transactions)).toHaveLength(before);
    const done = await confirmTally(db, 'A', r.cards[0]!.requestId, {}, today);
    expect(done.canUndo).toBe(true);
    expect(await db.select().from(transactions)).toHaveLength(before + 1);
    await undoTally(db, 'A', r.cards[0]!.requestId, today);
    expect(await db.select().from(transactions)).toHaveLength(before);
  });

  it('“categorize the Costco charge as Groceries” picks Groceries on the card, even without Gemini', async () => {
    const { db, cat } = await setup();
    const r = await askAnything(db, 'A', 'categorize the Costco charge as Groceries', builtIn);
    const p = proposalOf(r.cards[0]);
    expect(p.form?.category?.selected).toBe(cat('Groceries'));
    expect(p.lines.find((l) => l.label === 'Category')?.value).toBe('Groceries');
    await confirmTally(db, 'A', r.cards[0]!.requestId, { categoryId: cat('Groceries') }, today);
    const [costco] = await db.select().from(transactions).where(eq(transactions.name, 'Costco'));
    expect(costco!.categoryId).toBe(cat('Groceries'));
  });

  it('picks the named category when Gemini leaves it out or gives the wrong id', async () => {
    const { db, cat } = await setup();
    const gemini =
      (action: Record<string, unknown>): Reader =>
      async () => ({ actions: [action] });
    const left = await askAnything(db, 'A', 'categorize the Costco charge as Groceries', { ...builtIn, reader: gemini({ tool: 'setCategory', findText: 'Costco' }) });
    expect(proposalOf(left.cards[0]).form?.category?.selected).toBe(cat('Groceries'));
    const wrong = await askAnything(db, 'A', 'categorize the Costco charge as Groceries', {
      ...builtIn,
      reader: gemini({ tool: 'setCategory', findText: 'Costco', categoryId: cat('Restaurants'), category: 'Groceries' }),
    });
    expect(proposalOf(wrong.cards[0]).form?.category?.selected).toBe(cat('Groceries'));
  });

  it('answers a sentence Gemini reads as a question, instead of refusing it', async () => {
    const { db } = await setup();
    const reader: Reader = async () => ({ actions: [{ tool: 'reply', question: true }] });
    const r = await askAnything(db, 'A', 'change in my net worth', { ...builtIn, reader });
    expect(r.cards).toEqual([]);
    expect(r.answer!.text).toMatch(/^Assets \$12,500.75 \(cash\) − liabilities \$1,234.56 \(credit cards\) = net worth \$11,266.19/);
    // Gemini read it, so it counts.
    expect((await db.select().from(assistantRequests)).map((x) => x.via)).toEqual(['gemini']);
  });
});

describe('Ask Tally with Gemini', () => {
  it('answers a question through the agent, telling Gemini the only pages it may name', async () => {
    const { db } = await setup();
    const turns: Turn[] = [];
    const model: AgentModel = {
      model: 'fake',
      async turn(t): Promise<Part[]> {
        turns.push(t);
        t.onText('About **$11,266.19**.');
        return [{ text: 'About **$11,266.19**.' }];
      },
    };
    const r = await askAnything(db, 'A', 'What’s my net worth?', { ...builtIn, model, reader: async () => ({ actions: [] }) });
    // Tally's own net worth sentence comes first, then Gemini's words.
    expect(r.answer).toMatchObject({
      text: 'Assets $12,500.75 (cash) − liabilities $1,234.56 (credit cards) = net worth $11,266.19, as of Dec 17, 2026, from your account balances.\n\nAbout **$11,266.19**.',
      via: 'gemini',
    });
    // The net worth was looked up before Gemini answered, so its panel shows.
    expect(panelOf(r.answer!.panels, 'networth')?.netWorthCents).toBe(1_126_619);
    expect(turns[0]!.system).toMatch(/use only these names/);
    expect(turns[0]!.system).toContain('Accounts');
    expect(turns[0]!.system).not.toContain('Forecast,'); // Forecast is off for this person.
  });
});

describe('Net worth: one breakdown on every path (QA 2026-12-18)', () => {
  /** A home and its mortgage, besides the card and checking: the phone netted them, the laptop didn't. */
  async function withHome() {
    const s = await setup(['assistant', 'agent', 'forecast']);
    await s.db.insert(accounts).values([
      { name: 'Almond Creek', type: 'real_estate', balanceCents: 129_671_796 },
      { name: 'Almond Creek mortgage', type: 'loan', balanceCents: -127_671_796 },
    ]);
    return s;
  }
  const model = (...steps: ((t: Turn) => Part[])[]): AgentModel & { turns: Turn[] } => {
    const turns: Turn[] = [];
    return {
      model: 'fake',
      turns,
      async turn(t) {
        turns.push({ ...t, contents: structuredClone(t.contents) });
        return steps[Math.min(turns.length - 1, steps.length - 1)]!(t);
      },
    };
  };
  const say = (text: string) => (t: Turn) => {
    t.onText(text);
    return [{ text }];
  };

  it('states assets − liabilities = net worth the same way whichever path answers, matching Home to the cent', async () => {
    const { db } = await withHome();
    const home = netWorthOf(await listAccounts(db));
    const statement =
      `Assets ${money(home.assetsCents)} (cash, homes at estimated value) − liabilities ${money(-home.debtsCents)} (credit cards, mortgages and loans)` +
      ` = net worth ${money(home.netWorthCents)}, as of Dec 17, 2026, from your account balances.`;
    expect(statement).toBe(
      'Assets $1,309,218.71 (cash, homes at estimated value) − liabilities $1,277,952.52 (credit cards, mortgages and loans) = net worth $31,266.19, as of Dec 17, 2026, from your account balances.',
    );
    const reader: Reader = async () => ({ actions: [] });
    const answers = {
      builtIn: await askAnything(db, 'A', 'What’s my net worth?', builtIn),
      gemini: await askAnything(db, 'A', 'What’s my net worth?', { ...builtIn, reader, model: model(say('Your homes make up most of it.')) }),
      // Gemini picks the tool itself here (the words don't say net worth).
      geminiPicks: await askAnything(db, 'A', 'How am I doing overall', {
        ...builtIn,
        reader,
        model: model(() => [{ functionCall: { name: 'net_worth', args: {} } }], say('Mostly your home.')),
      }),
      geminiBusy: await askAnything(db, 'A', 'What’s my net worth?', {
        ...builtIn,
        reader,
        model: model(() => {
          throw new AiFailure('Gemini had a problem (503). Try again in a few minutes.', 'busy');
        }),
      }),
    };
    for (const [path, r] of Object.entries(answers)) {
      expect(r.answer!.text, path).toContain(statement);
      expect(r.answer!.text.match(/= net worth/g), path).toHaveLength(1);
      expect(r.answer!.text, path).not.toMatch(/-\$/);
      expect(panelOf(r.answer!.panels, 'networth'), path).toMatchObject({ netWorthCents: home.netWorthCents, assetsCents: home.assetsCents, debtsCents: home.debtsCents });
    }
    // The forecast's "net worth today" is Home's too.
    const onTrack = await askAnything(db, 'A', 'Am I on track?', builtIn);
    expect(panelOf(onTrack.answer!.panels, 'forecast')?.netWorthCents).toBe(home.netWorthCents);
  });

  it('gives Gemini liabilities as positive amounts owed, never a negative to subtract', async () => {
    const { db } = await withHome();
    const m = model(say('ok'));
    await askAnything(db, 'A', 'What’s my net worth?', { ...builtIn, reader: async () => ({ actions: [] }), model: m });
    const asked = m.turns[0]!.contents.at(-1)!.parts[0]!.text!;
    const facts = JSON.parse(asked.slice(asked.indexOf('[')).replace(/\)$/, '')) as { facts: Record<string, unknown> }[];
    const nw = facts[0]!.facts;
    expect(nw).toMatchObject({ netWorth: '$31,266.19', assets: '$1,309,218.71', liabilitiesOwed: '$1,277,952.52' });
    expect(nw.liabilitiesOwedByKind).toEqual([
      { kind: 'Credit cards', covers: 'credit cards', amount: '$1,234.56' },
      { kind: 'Loans & mortgages', covers: 'mortgages and loans', amount: '$1,276,717.96' },
    ]);
    expect(JSON.stringify(nw)).not.toMatch(/-\$/);
    expect(m.turns[0]!.system).toMatch(/never “subtracting -\$1,200.00”/);
    expect(m.turns[0]!.system).toMatch(/a mortgage is never taken off a home’s value/);
  });

  it('writes other amounts so they can’t read as a double negative', async () => {
    const { db } = await withHome();
    const m = model(say('ok'));
    await askAnything(db, 'A', 'Show my Costco charges', { ...builtIn, reader: async () => ({ actions: [] }), model: m });
    const asked = m.turns[0]!.contents.at(-1)!.parts[0]!.text!;
    expect(asked).toContain('"amount":"$185.32 out"');
    expect(asked).toContain('"totalOfMatches":"$185.32 out"');
    expect(asked).not.toMatch(/-\$/);
  });
});
