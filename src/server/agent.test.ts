import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { accounts, agentMessages, categories, holdings, priceHistory, securities, transactions, user } from '@/db/schema';
import type { AgentEvent } from '@/lib/agent/events';
import type { Panel } from '@/lib/agent/panels';
import { netWorthOf } from '@/lib/net-worth';
import { summarize } from '@/lib/summary';
import { AiFailure } from './ai';
import { chatMessages, fallbackNote, MAX_ROUNDS, runAgent, type AgentDeps } from './agent';
import { AGENT_DAILY_LIMIT } from './agent/chats';
import { AGENT_TOOLS } from './agent/tools';
import type { AgentModel, Part, Turn } from './agent/gemini';
import { flows, listAccounts } from './data';
import { setFeatures } from './mutations';
import type { QuoteSource } from './quotes';
import { testDb } from './test-db';

// These features can only be on once a Gemini key is set up; the tests fake every Gemini answer.
beforeEach(() => vi.stubEnv('GEMINI_API_KEY', 'test-key'));
afterEach(() => vi.unstubAllEnvs());

const today = '2026-12-04';
const now = new Date('2026-12-04T18:00:00Z');

const noQuotes: QuoteSource = async () => null;

/** Stands in for Gemini: each turn answers with the next script step. */
function scripted(...steps: ((turn: Turn) => Part[])[]): AgentModel & { turns: Turn[] } {
  const turns: Turn[] = [];
  return {
    model: 'fake',
    turns,
    async turn(t) {
      turns.push({ ...t, contents: structuredClone(t.contents) });
      const step = steps[Math.min(turns.length - 1, steps.length - 1)]!;
      return step(t);
    },
  };
}
const say = (text: string) => (t: Turn) => {
  t.onText(text);
  return [{ text }];
};
const call = (name: string, args: Record<string, unknown> = {}) => () => [{ functionCall: { name, args } }];

async function setup() {
  const db = await testDb();
  await db.insert(user).values([
    { id: 'A', name: 'Sam Ninh', email: 'a@x.test' },
    { id: 'B', name: 'Alex', email: 'b@x.test' },
  ]);
  await setFeatures(db, 'A', ['agent']);
  const [card] = await db
    .insert(accounts)
    .values({ plaidAccountId: 'p1', name: 'Chase Freedom', type: 'credit_card', institutionName: 'Chase', balanceCents: -120_000 })
    .returning({ id: accounts.id });
  const [checking] = await db
    .insert(accounts)
    .values({ plaidAccountId: 'p2', name: 'Checking', type: 'checking', institutionName: 'Chase', balanceCents: 900_000 })
    .returning({ id: accounts.id });
  const cats = await db.select().from(categories);
  const cat = (name: string, kind = 'expense') => cats.find((c) => c.name === name && c.kind === kind)!.id;
  const bank = (accountId: number, date: string, amountCents: number, name: string, categoryId: number) =>
    db.insert(transactions).values({ accountId, date, amountCents, name, merchant: name, plaidTransactionId: `${name}-${date}-${amountCents}`, categoryId });
  await bank(card!.id, '2026-11-03', -18_500, 'Costco', cat('Groceries'));
  await bank(card!.id, '2026-11-12', -48_000, 'United Airlines', cat('Travel'));
  await bank(card!.id, '2026-11-20', -6_250, 'Costco', cat('Groceries'));
  await bank(checking!.id, '2026-11-15', 500_000, 'Payroll', cat('Paycheck', 'income'));
  return { db, card: card!.id, checking: checking!.id };
}

async function ask(db: Awaited<ReturnType<typeof testDb>>, text: string, deps: Partial<AgentDeps> = {}, chatId: number | null = null, userId = 'A') {
  const events: AgentEvent[] = [];
  await runAgent(db, userId, { chatId, text }, (e) => events.push(e), { model: null, quotes: noQuotes, reader: null, today, now, ...deps });
  const panels = events.filter((e): e is Extract<AgentEvent, { type: 'panel' }> => e.type === 'panel').map((e) => e.panel);
  const text_ = events.filter((e) => e.type === 'text').map((e) => (e as { text: string }).text).join('');
  const done = events.find((e) => e.type === 'done') as Extract<AgentEvent, { type: 'done' }> | undefined;
  const chat = (events.find((e) => e.type === 'chat') as { chatId: number }).chatId;
  return { events, panels, text: text_, done, chat };
}

const panelOf = <T extends Panel['type']>(panels: Panel[], type: T) => panels.find((p) => p.type === type) as Extract<Panel, { type: T }>;

describe('Tally agent', () => {
  it('is off until the person turns it on', async () => {
    const { db } = await setup();
    await expect(runAgent(db, 'B', { chatId: null, text: 'How am I doing?' }, () => {}, { model: null, quotes: noQuotes, reader: null, today })).rejects.toThrow(/turned off/);
  });

  it('lets Gemini pick a tool, shows its panel, streams the answer and saves both messages', async () => {
    const { db } = await setup();
    // The question clearly asks for November's cash flow, so it's looked up before Gemini reads it.
    const model = scripted(say('You spent **$727.50** in November, mostly on a flight.'));
    const r = await ask(db, 'Where did my money go in November?', { model });

    const nov = summarize(await flows(db, '2026-11-01', '2026-11-30'));
    expect(nov.spending).toBe(72_750);
    const panel = panelOf(r.panels, 'cashflow');
    expect(panel).toMatchObject({ href: '/cash-flow?m=2026-11', label: 'November 2026', spendingCents: nov.spending, incomeCents: nov.income });
    expect(panel.categories.map((c) => [c.name, c.cents])).toEqual([
      ['Travel', 48_000],
      ['Groceries', 24_750],
    ]);
    expect(r.events.map((e) => e.type)).toEqual(['chat', 'step', 'panel', 'stepDone', 'text', 'done']);
    expect(r.text).toBe('You spent **$727.50** in November, mostly on a flight.');
    expect(r.done).toMatchObject({ via: 'gemini' });

    // Gemini got the facts with the question, amounts already written as dollars, and answered in one turn.
    expect(model.turns).toHaveLength(1);
    const asked = model.turns[0]!.contents.at(-1)!.parts[0]!.text!;
    expect(asked).toMatch(/^Where did my money go in November\?\n\n\(Tally already looked these up/);
    expect(asked).toContain('"spending":"$727.50"');
    expect(asked).toContain('"income":"$5,000.00"');
    const second = model.turns[0]!;
    expect(second.system).toMatch(/not a licensed financial advisor/);
    expect(second.system).toMatch(/never “down -24.0%”/);

    const saved = await chatMessages(db, 'A', r.chat);
    expect(saved.map((m) => [m.role, m.text])).toEqual([
      ['user', 'Where did my money go in November?'],
      ['agent', 'You spent **$727.50** in November, mostly on a flight.'],
    ]);
    expect(saved[1]!.panels).toEqual(r.panels);
    expect(saved[1]!.steps).toEqual([{ label: 'Reading November 2026’s cash flow' }]);
  });

  it('lets Gemini pick the tool when the words don’t say, and sends the facts back', async () => {
    const { db } = await setup();
    const model = scripted(call('cash_flow', { month: '2026-11' }), say('November was mostly travel.'));
    const r = await ask(db, 'Anything I should know about?', { model });
    expect(r.events.map((e) => e.type)).toEqual(['chat', 'step', 'panel', 'stepDone', 'text', 'done']);
    const response = model.turns[1]!.contents.at(-1)!.parts[0]!.functionResponse!;
    expect(response.name).toBe('cash_flow');
    expect(response.response).toMatchObject({ facts: { spending: '$727.50' } });
  });

  it('sends the chat so far with a follow-up, and keeps it to this person’s chat', async () => {
    const { db } = await setup();
    const first = await ask(db, 'What’s my net worth?', { model: scripted(say('About $7,800.')) });
    const model = scripted(say('Up from last month.'));
    const follow = await ask(db, 'And compared with last month?', { model }, first.chat);
    expect(follow.chat).toBe(first.chat);
    // Earlier turns go back as words only (the facts sent with them aren't repeated).
    const sent = model.turns[0]!.contents.map((c) => [c.role, c.parts[0]!.text]);
    expect(sent.slice(0, 2)).toEqual([
      ['user', 'What’s my net worth?'],
      ['model', 'About $7,800.'],
    ]);
    expect(sent[2]![1]).toMatch(/^And compared with last month\?/);
    // Someone else's chat id starts a new chat instead.
    await setFeatures(db, 'B', ['agent']);
    const other = await ask(db, 'Hi', {}, first.chat, 'B');
    expect(other.chat).not.toBe(first.chat);
  });

  it('makes Gemini answer in words after the last round of tool calls', async () => {
    const { db } = await setup();
    const model = scripted(call('net_worth'), call('net_worth'), call('net_worth'), call('net_worth'), say('Done.'));
    const r = await ask(db, 'net worth', { model });
    expect(model.turns).toHaveLength(MAX_ROUNDS + 1);
    expect(model.turns.at(-1)!.final).toBe(true);
    expect(model.turns.slice(0, -1).every((t) => !t.final)).toBe(true);
    // The same panel is shown once.
    expect(r.panels).toHaveLength(1);
  });

  it('answers with the built-in reader when Gemini isn’t set up, with Home’s net worth', async () => {
    const { db } = await setup();
    const r = await ask(db, 'What is my net worth?');
    const t = netWorthOf(await listAccounts(db));
    expect(panelOf(r.panels, 'networth')).toMatchObject({ netWorthCents: t.netWorthCents, assetsCents: 900_000, debtsCents: -120_000 });
    expect(r.text).toBe('Your net worth is $7,800.00: $9,000.00 in assets and $1,200.00 in debts.');
    expect(r.done).toMatchObject({ via: 'built-in', note: 'Gemini isn’t set up, so this is the short version.' });
  });

  it('falls back to the built-in reader when Gemini fails, keeping what it already looked up', async () => {
    const { db } = await setup();
    const model = scripted(call('net_worth'), () => {
      throw new AiFailure('Gemini took too long to answer. Try again in a moment.', 'slow');
    });
    const r = await ask(db, 'Anything I should know about?', { model });
    // Net worth (Gemini's pick) is said, then the built-in reader's own picks are looked up.
    expect(r.events.filter((e) => e.type === 'step')).toHaveLength(3);
    expect(r.text).toMatch(/^Your net worth is \$7,800.00/);
    expect(r.done?.note).toBe('Gemini took too long, so this is the short version. Ask again for the full answer.');
    const [, answer] = await db.select().from(agentMessages).orderBy(agentMessages.id);
    expect(answer!.via).toBe('built-in');
  });

  it('words the fallback note as one plain sentence, keeping the fix for setup problems', () => {
    const busy = fallbackNote(new AiFailure('Gemini had a problem (503: This model is currently experiencing high demand.). Try again in a few minutes.', 'busy'));
    expect(busy).toBe('Gemini is busy right now, so this is the short version. Ask again in a few minutes for the full answer.');
    expect(busy).not.toMatch(/\(/);
    expect(fallbackNote(new AiFailure('x', 'limit'))).toMatch(/^Gemini’s free limit was reached/);
    expect(fallbackNote(new AiFailure('x', 'offline'))).toMatch(/^Tally couldn’t reach Gemini/);
    const setup = fallbackNote(new AiFailure('Gemini says the key in GEMINI_API_KEY is not valid. Make a new key in Google AI Studio and paste it into Vercel.', 'setup'));
    expect(setup).toBe('This is the short version, because Gemini couldn’t answer. Gemini says the key in GEMINI_API_KEY is not valid. Make a new key in Google AI Studio and paste it into Vercel.');
  });

  it('stops using Gemini after the daily limit', async () => {
    const { db } = await setup();
    const first = await ask(db, 'hi', { model: scripted(say('Hello.')) });
    await db.insert(agentMessages).values(Array.from({ length: AGENT_DAILY_LIMIT - 1 }, () => ({ chatId: first.chat, userId: 'A', role: 'agent' as const, text: 'x', via: 'gemini' as const })));
    const model = scripted(say('never'));
    const r = await ask(db, 'What is my net worth?', { model });
    expect(model.turns).toHaveLength(0);
    expect(r.done?.note).toMatch(/100 times in the last day/);
  });

  it('hands changes to Ask Tally: a card to confirm, nothing changed yet', async () => {
    const { db, checking } = await setup();
    void checking;
    const before = await db.select().from(transactions);
    const r = await ask(db, 'Add income of $400 on Nov 20');
    const cards = r.events.find((e) => e.type === 'cards') as Extract<AgentEvent, { type: 'cards' }>;
    expect(cards.cards).toHaveLength(1);
    expect('proposal' in cards.cards[0]! && cards.cards[0].proposal.title).toBe('Add one-time income');
    expect(r.text).toMatch(/tap Confirm/);
    expect(await db.select().from(transactions)).toHaveLength(before.length);
    const saved = await chatMessages(db, 'A', r.chat);
    expect(saved[1]!.cards).toEqual([{ requestId: cards.cards[0]!.requestId, status: 'proposed', result: null }]);
  });

  it('tells Gemini that Ask Tally’s version 2 changes go to make_change too', () => {
    const description = AGENT_TOOLS.find((t) => t.name === 'make_change')!.description;
    for (const words of ['mortgage', 'holding', 'cost basis', 'home value', 'Forecast', 'new category', 'nickname', 'account entered by hand', 'watching', 'bug']) {
      expect(description).toContain(words);
    }
  });

  it('finds transactions by name', async () => {
    const { db } = await setup();
    const r = await ask(db, 'Show my Costco charges');
    const panel = panelOf(r.panels, 'transactions');
    expect(panel).toMatchObject({ count: 2, totalCents: -24_750, href: '/transactions?q=costco' });
    expect(panel.rows.map((x) => x.date)).toEqual(['2026-11-20', '2026-11-03']);
  });

  it('says how investments did, with the Investments page’s value and gain and the past year next to the S&P 500', async () => {
    const { db } = await setup();
    const [brokerage] = await db
      .insert(accounts)
      .values({ plaidAccountId: 'p3', name: 'Brokerage', type: 'investment', institutionName: 'Fidelity', balanceCents: 150_000 })
      .returning({ id: accounts.id });
    const [vti, cash] = await db
      .insert(securities)
      .values([
        { plaidSecurityId: 's-vti', ticker: 'VTI', name: 'Vanguard Total', type: 'etf' },
        { plaidSecurityId: 's-cash', ticker: 'CUR:USD', name: 'Cash', type: 'cash', isCash: true },
      ])
      .returning({ id: securities.id });
    await db.insert(holdings).values([
      { accountId: brokerage!.id, securityId: vti!.id, quantity: 10, price: 100, valueCents: 100_000, costBasisCents: 80_000 },
      { accountId: brokerage!.id, securityId: cash!.id, quantity: 500, price: 1, valueCents: 50_000 },
    ]);
    await db.insert(priceHistory).values([
      { symbol: 'SPY', date: '2025-12-05', close: 500 },
      { symbol: 'SPY', date: '2026-12-03', close: 550 },
      { symbol: 'VTI', date: '2025-12-05', close: 80 },
      { symbol: 'VTI', date: '2026-12-03', close: 100 },
    ]);
    const r = await ask(db, 'How is my portfolio doing?');
    const p = panelOf(r.panels, 'investments');
    expect(p).toMatchObject({ valueCents: 150_000, gainCents: 20_000, gainPercent: 0.25, benchLabel: 'S&P 500' });
    expect(p.benchReturn).toBeCloseTo(0.1);
    // $1,000 of VTI up 25 % plus $500 cash flat: +$200 on $1,300.
    expect(p.yearReturn).toBeCloseTo(200 / 1300);
    expect(r.text).toBe('Your investments are worth $1,500.00, up $200.00 over what you paid. Over the past year today’s holdings moved +15.4%, against +10.0% for the S&P 500.');
  });

  it('keeps no agent rows when the feature is off', async () => {
    const { db } = await setup();
    await setFeatures(db, 'A', []);
    await expect(ask(db, 'hi')).rejects.toThrow(/turned off/);
    expect(await db.select().from(agentMessages).where(eq(agentMessages.userId, 'A'))).toHaveLength(0);
  });
});
