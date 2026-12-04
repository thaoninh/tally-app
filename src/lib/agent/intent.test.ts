import { describe, expect, it } from 'vitest';
import { builtInTools, monthIn, prefetchTools } from './intent';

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
