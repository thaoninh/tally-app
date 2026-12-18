import { describe, expect, it } from 'vitest';
import { builtInPlan, builtInTools, monthIn, prefetchTools, routeOf, yearIn } from './intent';

const today = '2026-12-04';
const tools = (q: string) => builtInTools(q, today).map((c) => c.tool);

describe('Tally agent built-in reader', () => {
  it('picks the tool a common question is about', () => {
    expect(tools('How is my investment doing?')).toEqual(['investments']);
    expect(tools('how is my porfolio doing')).toEqual(['cash_flow', 'upcoming']); // a typo it can't place
    expect(tools('How is my portfolio doing?')).toEqual(['investments']);
    expect(tools('What bills are coming up?')).toEqual(['upcoming']);
    expect(tools('What is my net worth?')).toEqual(['net_worth']);
    expect(tools('When will the mortgage be paid off?')).toEqual(['mortgages']);
    expect(tools('Did Alex get his paycheck?')).toEqual(['income']);
    expect(tools('Am I on track for next year?')).toEqual(['forecast']);
    expect(tools('Is Chase connected?')).toEqual(['connections']);
    expect(tools('How is this week going?')).toEqual(['this_week']);
  });

  it('reads the month of a spending question', () => {
    expect(builtInTools('Where did my money go in November?', today)).toEqual([{ tool: 'cash_flow', month: '2026-11' }]);
    expect(builtInTools('How much did I spend last month', today)).toEqual([{ tool: 'cash_flow', month: '2026-11' }]);
    expect(builtInTools('spending this month', today)).toEqual([{ tool: 'cash_flow', month: '2026-12' }]);
  });

  it('can answer two things at once', () => {
    expect(tools('How are my investments and my net worth?')).toEqual(['investments', 'net_worth']);
  });

  it('sends changes to Ask Tally, but not questions about spending', () => {
    expect(builtInTools('Add income of $400 on Nov 20', today)).toEqual([{ tool: 'make_change', sentence: 'Add income of $400 on Nov 20' }]);
    expect(tools('Spent $35 cash at the farmers market yesterday')).toEqual(['make_change']);
    expect(tools('I cancelled Hulu')).toEqual(['make_change']);
    expect(tools('How much have I spent on $5 coffees?')).not.toContain('make_change');
  });

  it('finds transactions by name', () => {
    expect(builtInTools('Show my Costco charges', today)).toEqual([{ tool: 'find_transactions', query: 'costco' }]);
  });

  it('falls back to this month and what’s coming up', () => {
    expect(tools('hello')).toEqual(['cash_flow', 'upcoming']);
  });
});

describe('monthIn', () => {
  it('takes the latest month by that name that isn’t in the future', () => {
    expect(monthIn('in march', today)).toBe('2026-03');
    expect(monthIn('in dec', today)).toBe('2026-12');
    expect(monthIn('may i ask', '2026-04-10')).toBeUndefined();
    expect(monthIn('in may', '2026-04-10')).toBe('2025-05');
    expect(monthIn('nothing here', today)).toBeUndefined();
  });
});

describe('prefetchTools', () => {
  it('looks up only what the words clearly ask for, never a change', () => {
    expect(prefetchTools('How are my investments doing?', today)).toEqual([{ tool: 'investments' }]);
    expect(prefetchTools('hello', today)).toEqual([]);
    expect(prefetchTools('Add income of $400 on Nov 20', today)).toEqual([]);
  });
});

describe('routeOf: a question or a change (QA 2026-12-17)', () => {
  it('reads questions as questions', () => {
    for (const q of [
      'What’s my net worth?',
      'How much did I spend in December?',
      'Show my Costco charges',
      'net worth',
      'Did Alex get his paycheck?',
      'is chase connected',
      'how are my investments',
    ]) {
      expect(routeOf(q), q).toBe('question');
    }
  });

  it('reads changes as changes, polite or not', () => {
    for (const c of [
      'Add income of $400 on Nov 20',
      'I need to enter an income of $400 for the date November 20',
      'Spent $35 cash at the farmers market yesterday',
      'categorize the Costco charge as Groceries',
      'Can you put the Costco charge on Dec 2 under Groceries',
      'please rename Property 1 to Elm St',
      'I cancelled Hulu',
      'watch NVDA',
    ]) {
      expect(routeOf(c), c).toBe('change');
    }
  });

  it('leaves the rest to Gemini', () => {
    expect(routeOf('hello')).toBe('unsure');
    expect(routeOf('my raise came through')).toBe('unsure');
  });

  it('takes a statement with an amount as something to record', () => {
    expect(routeOf('Home mortgage balance is $412,300 as of Dec 1')).toBe('change');
    expect(routeOf('net worth over $1,000,000?')).toBe('question');
  });

  it('says when the built-in reader only guessed', () => {
    expect(builtInPlan('hello', today).guessed).toBe(true);
    expect(builtInPlan('net worth', today)).toEqual({ calls: [{ tool: 'net_worth' }], guessed: false });
  });
});

describe('yearIn', () => {
  const today = '2026-12-17';
  it('reads this year, year to date, last year and a named past year; never a future one', () => {
    expect(yearIn('how much did i spend this year', today)).toBe('2026');
    expect(yearIn('income ytd', today)).toBe('2026');
    expect(yearIn('spending year to date', today)).toBe('2026');
    expect(yearIn('what did i earn last year', today)).toBe('2025');
    expect(yearIn('spending in 2024', today)).toBe('2024');
    expect(yearIn('spending in 2031', today)).toBeUndefined();
    expect(yearIn('am i on track for next year', today)).toBeUndefined();
    expect(yearIn('spent $2024 on rent', today)).toBeUndefined();
  });

  it('sends a year question to Cash flow and Income for that year', () => {
    expect(builtInPlan('How much did I spend this year?', today).calls).toEqual([{ tool: 'cash_flow', month: '2026' }]);
    expect(builtInPlan('What is my income this year?', today).calls).toEqual([
      { tool: 'income', month: '2026' },
      { tool: 'cash_flow', month: '2026' },
    ]);
    // A month named in the question still wins.
    expect(builtInPlan('How much did I spend in November?', today).calls).toEqual([{ tool: 'cash_flow', month: '2026-11' }]);
  });
});
