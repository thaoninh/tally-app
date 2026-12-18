import { describe, expect, it } from 'vitest';
import { AI_SCHEMA, assistantPrompt, categoryIn, draftsFromAi, fillFromSentence, findAmount, QUESTION_REPLY, readCategorize, readDelete, readEntry, readsAsOneEntry } from './draft';
import { bestMatches, nameScore } from './match';

describe('the built-in reader', () => {
  it('reads the example from the design', () => {
    expect(readEntry('I need to enter an income of $400 for the date November 20')).toEqual({
      tool: 'addEntry',
      kind: 'income',
      amountCents: 40000,
      dateText: 'november 20',
    });
  });

  it('reads spending with a place and a day', () => {
    expect(readEntry('spent $35.50 at the farmers market yesterday')).toEqual({
      tool: 'addEntry',
      kind: 'expense',
      amountCents: 3550,
      dateText: 'yesterday',
      description: 'Farmers market',
    });
  });

  it('leaves out a, an, my or our before the description', () => {
    expect(readEntry('I paid $25 cash for a haircut yesterday')?.description).toBe('Haircut');
    expect(readEntry('spent $60 at an oil change place on Monday')?.description).toBe('Oil change place');
    expect(readEntry('paid $40 for my piano lesson today')?.description).toBe('Piano lesson');
    expect(readEntry('spent $12 at Amazon yesterday')?.description).toBe('Amazon');
  });

  it('leaves money in or out open when the words don’t say', () => {
    expect(readEntry('$20 on 11/28')?.kind).toBeUndefined();
  });

  it('needs an amount', () => {
    expect(readEntry('put Costco under Groceries')).toBeNull();
  });

  it('reads amounts as cents', () => {
    expect(findAmount('$1,234.5')).toBe(123450);
    expect(findAmount('40 bucks')).toBe(4000);
    expect(findAmount('400 dollars')).toBe(40000);
    expect(findAmount('on 11/20')).toBeUndefined();
  });
});

describe('reading Gemini’s answer', () => {
  it('turns its fields into drafts, dollars into cents, and drops what is malformed', () => {
    const drafts = draftsFromAi({
      actions: [
        { tool: 'addEntry', kind: 'income', amount: 400, date: 'November 20', categoryId: 7, account: null },
        { tool: 'setCategory', findText: 'Costco', findDate: 'Dec 2', categoryId: 3 },
        { tool: 'dropDatabase' },
        { tool: 'stopUpcoming' },
      ],
    });
    expect(drafts).toEqual([
      { tool: 'addEntry', kind: 'income', amountCents: 40000, dateText: 'November 20', categoryId: 7 },
      { tool: 'setCategory', find: { text: 'Costco', dateText: 'Dec 2' }, categoryId: 3 },
    ]);
  });

  it('keeps at most three actions and ignores nonsense', () => {
    expect(draftsFromAi({ actions: Array(5).fill({ tool: 'reply', reply: 'hi' }) })).toHaveLength(3);
    expect(draftsFromAi(null)).toEqual([]);
    expect(draftsFromAi({ actions: 'x' })).toEqual([]);
    expect(draftsFromAi({ actions: [{ tool: 'addEntry', amount: -5 }] })).toEqual([{ tool: 'addEntry' }]);
  });

  it('reads a new amount from a date for recurring income', () => {
    expect(draftsFromAi({ actions: [{ tool: 'editIncomeSource', source: 'My paycheck', amount: 4800, effective: 'Jan 1' }] })).toEqual([
      { tool: 'editIncomeSource', source: 'My paycheck', amountCents: 480000, effectiveText: 'Jan 1' },
    ]);
  });

  it('sends Gemini names only, never amounts or balances', () => {
    const prompt = assistantPrompt('income of $400 on Nov 20', {
      today: '2026-12-04',
      accounts: ['Rewards Checking ••2684 · American Express', 'Cash'],
      categories: [{ id: 7, label: 'Paycheck', kind: 'income' }],
      incomeSources: ['My paycheck'],
    });
    expect(prompt).toContain('Today is 2026-12-04.');
    expect(prompt).toContain('7: Paycheck (income)');
    expect(prompt).toContain('User request: "income of $400 on Nov 20"');
    expect(prompt).toContain('never work out dates yourself');
  });
});

describe('name matching', () => {
  it('finds accounts and categories by loose names', () => {
    expect(nameScore('amex checking', 'Rewards Checking · American Express')).toBeGreaterThanOrEqual(0.6);
    expect(nameScore('groceries', 'Grocery')).toBeGreaterThanOrEqual(0.6);
    expect(nameScore('hulu', 'Netflix')).toBe(0);
    const cats = ['Groceries', 'Gas', 'Property 1 · Rent', 'Property 2 · Rent'];
    expect(bestMatches('property 1 rent', cats, (c) => c)).toEqual(['Property 1 · Rent']);
    expect(bestMatches('rent', cats, (c) => c)).toEqual(['Property 1 · Rent', 'Property 2 · Rent']);
  });
});

describe('helping Gemini', () => {
  it('fills a new entry’s missing amount and date from the sentence, but only for a single action', async () => {
    const { fillFromSentence, draftShape } = await import('./draft');
    const sentence = 'I paid $25 cash for a haircut yesterday';
    expect(fillFromSentence([{ tool: 'addEntry', kind: 'expense' }], sentence)).toEqual([
      { tool: 'addEntry', kind: 'expense', amountCents: 2500, dateText: 'yesterday', description: 'Haircut' },
    ]);
    // Gemini's own values win.
    expect(fillFromSentence([{ tool: 'addEntry', kind: 'expense', amountCents: 3000, description: 'Haircut' }], sentence)[0]).toMatchObject({ amountCents: 3000, description: 'Haircut' });
    const two = [{ tool: 'addEntry' as const }, { tool: 'stopUpcoming' as const, name: 'Hulu' }];
    expect(fillFromSentence(two, sentence)).toBe(two);
    expect(draftShape([{ tool: 'addEntry', kind: 'expense', amountCents: 2500 }, { tool: 'setCategory', find: { text: 'x', dateText: 'Dec 2' }, category: 'Transfer' }])).toBe(
      'addEntry(kind,amountCents) setCategory(find.text,find.dateText,category)',
    );
  });

  it('asks Gemini for the action first, and shows it worked examples without real ids', () => {
    const items = AI_SCHEMA.properties.actions.items as unknown as { propertyOrdering: string[]; properties: Record<string, unknown> };
    expect(items.propertyOrdering[0]).toBe('tool');
    expect([...items.propertyOrdering].sort()).toEqual(Object.keys(items.properties).sort());
    const prompt = assistantPrompt('x', { today: '2026-12-04', accounts: [], categories: [], incomeSources: [] });
    expect(prompt).toContain('Request: I cancelled Hulu');
    expect(prompt).not.toMatch(/"categoryId":\d/);
  });
});

describe('version 2 answers from Gemini', () => {
  it('reads mortgage changes, keeping a $0 escrow and dropping a rate out of range', () => {
    expect(draftsFromAi({ actions: [{ tool: 'editMortgage', mortgage: 'home', balance: 412300, date: 'Dec 1', escrow: 0, rate: 59 }] })).toEqual([
      { tool: 'editMortgage', mortgage: 'home', balanceCents: 41_230_000, dateText: 'Dec 1', escrowCents: 0 },
    ]);
  });

  it('turns a money-out Forecast event into negative cents, once by default', () => {
    expect(draftsFromAi({ actions: [{ tool: 'editForecast', eventLabel: 'Car purchase', kind: 'expense', amount: 40000, eventYear: 2028 }] })).toEqual([
      { tool: 'editForecast', event: { label: 'Car purchase', kind: 'once', year: 2028, amountCents: -4_000_000 } },
    ]);
  });

  it('keeps only the last 4 digits of a mask and ignores a made-up account type', () => {
    expect(draftsFromAi({ actions: [{ tool: 'addAccount', name: 'Discover it', mask: 'ending 1234 9876', accountType: 'brokerage' }] })).toEqual([
      { tool: 'addAccount', name: 'Discover it', mask: '9876' },
    ]);
  });

  it('needs the thing to change: a holding, a symbol, a bug description', () => {
    expect(draftsFromAi({ actions: [{ tool: 'setHolding', shares: 5 }, { tool: 'watchSymbol' }, { tool: 'reportBug' }] })).toEqual([]);
  });

  it('matches “401k” to an account named 401(K)', () => {
    expect(nameScore('401k', 'Alex 401(K)')).toBeGreaterThanOrEqual(0.8);
  });

  it('leaves the actions of a turned-off feature out of the prompt, examples included', () => {
    const prompt = assistantPrompt('x', { today: '2026-12-04', accounts: [], categories: [], incomeSources: [], offTools: new Set(['editForecast', 'watchSymbol', 'unwatchSymbol']) });
    expect(prompt).not.toContain('editForecast');
    expect(prompt).not.toContain('watchSymbol');
    expect(prompt).toContain('- reportBug:');
    expect(prompt).toContain('Request: report a bug');
  });
});

describe('when the built-in reader may answer for Gemini', () => {
  it('only for one plain income or expense', () => {
    expect(readsAsOneEntry('I need to enter an income of $400 for the date November 20')).toBe(true);
    expect(readsAsOneEntry('spent $35.50 at the farmers market yesterday')).toBe(true);
    expect(readsAsOneEntry('I paid $25 cash for a haircut yesterday')).toBe(true);
    expect(readsAsOneEntry('Almond Creek mortgage balance is $322,000 as of Dec 1')).toBe(false);
    expect(readsAsOneEntry('spent $20 at Costco and $15 at Shell')).toBe(false);
    expect(readsAsOneEntry('add a $40k car purchase and assume 4% raises')).toBe(false);
    expect(readsAsOneEntry('I have 120 shares of ANT, cost $40 each')).toBe(false);
  });
});

describe('filling what Gemini left out of version 2 answers', () => {
  it('takes a mortgage balance’s date from “as of …”', async () => {
    const { fillFromSentence } = await import('./draft');
    const sentence = 'Almond Creek mortgage balance is $322,000 as of Dec 1, use the county value for Almond Creek, and add a $40k car purchase in 2028';
    const drafts = fillFromSentence(
      [
        { tool: 'editMortgage', mortgage: 'Almond Creek', balanceCents: 32_200_000 },
        { tool: 'chooseHomeValue', home: 'Almond Creek', source: 'county' },
        { tool: 'editForecast', event: { label: 'Car purchase', kind: 'once', year: 2028 } },
      ],
      sentence,
    );
    expect(drafts[0]).toMatchObject({ dateText: 'Dec 1' });
    expect(drafts[2]).toMatchObject({ event: { label: 'Car purchase', amountCents: -4_000_000, year: 2028 } });
  });

  it('keeps Gemini’s own values, reads money in, and leaves an unclear amount out', async () => {
    const { fillFromSentence } = await import('./draft');
    const mine = [{ tool: 'editMortgage' as const, balanceCents: 100, dateText: 'Nov 1' }];
    expect(fillFromSentence(mine, 'balance is $1 as of Dec 1')).toBe(mine);
    expect(fillFromSentence([{ tool: 'editForecast', event: { label: 'Inheritance', kind: 'once' } }], 'a $1.5 million inheritance in 2040')[0]).toMatchObject({
      event: { amountCents: 150_000_000 },
    });
    expect(fillFromSentence([{ tool: 'editForecast', event: { label: 'New car', kind: 'once' } }], 'we will get a $40k new car in 2028')[0]).toMatchObject({
      event: { amountCents: -4_000_000 },
    });
    const two = [{ tool: 'editForecast' as const, event: { label: 'Wedding', kind: 'once' as const } }];
    expect(fillFromSentence(two, 'a wedding costing $30k or $40k')).toBe(two);
  });

  it('takes a holding’s share count when there is only one', async () => {
    const { fillFromSentence } = await import('./draft');
    expect(fillFromSentence([{ tool: 'setHolding', holding: 'NVDA' }], 'I have 1,200 shares of NVDA in Robinhood')[0]).toMatchObject({ shares: 1200 });
    const two = [{ tool: 'setHolding' as const, holding: 'NVDA' }];
    expect(fillFromSentence(two, 'NVDA is 10 shares not 12 shares')).toBe(two);
  });

  it('takes a hand-entered holding’s account and share, and a holding’s account', async () => {
    const { fillFromSentence } = await import('./draft');
    expect(fillFromSentence([{ tool: 'addHolding', holding: 'FXAIX', ticker: 'FXAIX' }], 'Add FXAIX to Alex 401(K) as 40% of the account')[0]).toMatchObject({
      account: 'Alex 401(K)',
      percent: 40,
    });
    expect(fillFromSentence([{ tool: 'setHolding', holding: 'NVDA', shares: 500 }], 'I have 500 shares of NVDA in Robinhood individual')[0]).toMatchObject({
      account: 'Robinhood individual',
    });
    const mine = [{ tool: 'addHolding' as const, holding: 'VTI', account: 'Roth', percent: 10 }];
    expect(fillFromSentence(mine, 'add VTI to my IRA as 20%')).toBe(mine);
  });
});

describe('filing a charge under the category the sentence names (QA 2026-12-17)', () => {
  it('reads the category at the end of the sentence', () => {
    expect(categoryIn('categorize the Costco charge as Groceries')).toBe('Groceries');
    expect(categoryIn('put all Shell charges in November under Gas & car.')).toBe('Gas & car');
    expect(categoryIn('move the Uber ride to the Travel category')).toBe('Travel');
    expect(categoryIn('file all Uber charges in November as Travel')).toBe('Travel');
    expect(categoryIn('put the Costco charge in November')).toBeUndefined();
    expect(categoryIn('change the $400 income on Nov 20 to $450')).toBeUndefined();
  });

  it('fills in the category when Gemini left it out', () => {
    expect(fillFromSentence([{ tool: 'setCategory', find: { text: 'Costco' } }], 'categorize the Costco charge as Groceries')).toEqual([
      { tool: 'setCategory', find: { text: 'Costco' }, category: 'Groceries' },
    ]);
    // Gemini's own pick wins.
    const picked = [{ tool: 'setCategory' as const, find: { text: 'Costco' }, categoryId: 7 }];
    expect(fillFromSentence(picked, 'categorize the Costco charge as Groceries')).toBe(picked);
  });

  it('reads a filing request without Gemini', () => {
    expect(readCategorize('categorize the Costco charge as Groceries')).toEqual({ tool: 'setCategory', find: { text: 'Costco' }, category: 'Groceries' });
    expect(readCategorize('Put the Costco charge on Dec 2 under Groceries')).toEqual({ tool: 'setCategory', find: { text: 'Costco', dateText: 'dec 2' }, category: 'Groceries' });
    expect(readCategorize('file all Shell charges in November as Gas & car')).toEqual({
      tool: 'setCategory',
      find: { text: 'Shell', periodText: 'November', all: true },
      category: 'Gas & car',
    });
    expect(readCategorize('mark Netflix as recurring')).toBeNull();
    expect(readCategorize('income of $400 on Nov 20')).toBeNull();
  });

  it('never tells Gemini Ask Tally can only make changes, and gives it the real pages', () => {
    const prompt = assistantPrompt('x', { today: '2026-12-04', accounts: [], categories: [], incomeSources: [], pages: 'Pages in this app: Home, Accounts.' });
    expect(prompt).not.toMatch(/only make changes/i);
    expect(prompt).toContain('Pages in this app: Home, Accounts.');
    expect(prompt).toContain('Request: categorize the Costco charge as Groceries');
    expect(draftsFromAi({ actions: [{ tool: 'reply', question: true }] })).toEqual([{ tool: 'reply', text: QUESTION_REPLY, question: true }]);
    expect(draftsFromAi({ actions: [{ tool: 'reply', reply: 'Hi!' }] })).toEqual([{ tool: 'reply', text: 'Hi!' }]);
  });
});

describe('readDelete (QA 2026-12-18)', () => {
  it('reads a plain delete of one entry, with its amount and date when given', () => {
    expect(readDelete('Delete the Farmers market entry')).toEqual({ tool: 'deleteEntry', find: { text: 'Farmers market' } });
    expect(readDelete('please remove the $35 farmers market one on Nov 2.')).toEqual({ tool: 'deleteEntry', find: { text: 'farmers market', amountCents: 3500, dateText: 'nov 2' } });
    expect(readDelete('delete the side income I added by hand')).toEqual({ tool: 'deleteEntry', find: { text: 'side income' } });
  });

  it('leaves anything else to Gemini', () => {
    for (const s of ['delete the farmers market entry and the market run one', 'remove Netflix from recurring', 'delete the Groceries category', 'delete all Shell charges', 'delete the', 'spent $35 at the market']) {
      expect(readDelete(s), s).toBeNull();
    }
  });
});
