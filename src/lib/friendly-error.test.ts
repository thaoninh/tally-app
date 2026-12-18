import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { fieldLabel, friendlyError, friendlyMessage, isReworded, problemView } from './friendly-error';

const zodError = (schema: z.ZodType, value: unknown) => {
  const r = schema.safeParse(value);
  if (r.success) throw new Error('expected a failure');
  return r.error;
};

describe('friendlyError', () => {
  it('turns a too-large amount into dollars, never JSON', () => {
    const e = zodError(z.object({ amountCents: z.number().int().positive().max(100_000_000_00) }), { amountCents: 200_000_000_00 });
    expect(e.message.startsWith('[')).toBe(true);
    expect(friendlyError(e)).toBe('Amount must be $100,000,000 or less.');
    // The same text read back from a message (old Recent problems rows were saved like this).
    expect(friendlyMessage(e.message)).toBe('Amount must be $100,000,000 or less.');
  });

  it('keeps messages written on purpose in the schema', () => {
    const e = zodError(z.object({ description: z.string().trim().min(1, 'Describe it, for example Bonus') }), { description: ' ' });
    expect(friendlyError(e)).toBe('Describe it, for example Bonus');
  });

  it('words the common Zod problems', () => {
    expect(friendlyError(zodError(z.object({ amountCents: z.number().int().positive() }), { amountCents: 0 }))).toBe('Amount must be more than $0.');
    expect(friendlyError(zodError(z.object({ amountCents: z.number().int() }), { amountCents: 10.5 }))).toBe('Amount can have at most 2 decimal places.');
    expect(friendlyError(zodError(z.object({ years: z.number().int() }), { years: 1.5 }))).toBe('Years must be a whole number.');
    expect(friendlyError(zodError(z.object({ name: z.string().min(1) }), { name: '' }))).toBe('Name can’t be empty.');
    expect(friendlyError(zodError(z.object({ name: z.string().max(5) }), { name: 'abcdefg' }))).toBe('Name is too long: use at most 5 characters.');
    expect(friendlyError(zodError(z.object({ kind: z.enum(['a', 'b']) }), { kind: 'c' }))).toBe('Choose one of the options for kind.');
    expect(friendlyError(zodError(z.object({ investReturnPct: z.number().max(30) }), { investReturnPct: 71 }))).toBe('Investment return must be 30 or less.');
    expect(friendlyError(zodError(z.object({ events: z.array(z.object({ year: z.number().min(2026) })) }), { events: [{ year: 2020 }] }))).toBe(
      'Year must be at least 2026.',
    );
    expect(friendlyError(zodError(z.object({ categoryId: z.number() }), { categoryId: 'x' }))).toBe('Category must be a number.');
    expect(friendlyError(zodError(z.string().regex(/^\d+$/), 'x'))).toBe('Something you entered isn’t in the right format.');
  });

  it('falls back to naming the field', () => {
    const e = zodError(z.object({ balanceDate: z.string().refine(() => false) }), { balanceDate: 'x' });
    expect(friendlyError(e)).toBe('That value isn’t valid: balance date.');
  });

  it('rewords database and network errors, keeps plain ones', () => {
    expect(friendlyError(new Error('Failed query: select * from "transactions" where "date" >= $1\nparams: 2026-13-01'))).toMatch(/problem on Tally’s side/);
    expect(friendlyMessage('invalid input syntax for type date: "2026-13-31"')).toMatch(/problem on Tally’s side/);
    expect(friendlyMessage('duplicate key value violates unique constraint "rules_match"')).toBe('That already exists.');
    expect(friendlyMessage('TypeError: fetch failed')).toMatch(/couldn’t reach/);
    expect(friendlyMessage("Cannot read properties of undefined (reading 'id')")).toMatch(/problem on Tally’s side/);
    expect(friendlyError(new Error('That card is hidden'))).toBe('That card is hidden');
    expect(friendlyError(undefined)).toBe('Something went wrong. Please try again.');
    expect(friendlyMessage('')).toBe('Something went wrong. Please try again.');
  });

  it('says when it reworded something', () => {
    expect(isReworded('fetch failed')).toBe(true);
    expect(isReworded('Chase needs you to sign in again')).toBe(false);
  });
});

describe('fieldLabel', () => {
  it('reads field keys as words', () => {
    expect(fieldLabel(['amountCents'])).toBe('Amount');
    expect(fieldLabel(['events', 2, 'endYear'])).toBe('End year');
    expect(fieldLabel(['categoryId'])).toBe('Category');
    expect(fieldLabel(['balance_date'])).toBe('Balance date');
    expect(fieldLabel([])).toBeNull();
  });
});

describe('problemView', () => {
  it('shows a saved ZodError in words, with the JSON kept as detail', () => {
    const json = JSON.stringify([{ origin: 'number', code: 'too_big', maximum: 10000000000, inclusive: true, path: ['amountCents'], message: 'Too big: expected number to be <=10000000000' }]);
    const v = problemView({ kind: 'action', message: json, details: null });
    expect(v).toEqual({ area: 'Tally', text: 'Amount must be $100,000,000 or less.', technical: json });
  });

  it('keeps plain messages and lists details as lines', () => {
    const v = problemView({ kind: 'sync', message: 'Chase: the login changed', details: JSON.stringify({ code: 'ITEM_LOGIN_REQUIRED', other: null }) });
    expect(v).toEqual({ area: 'Refreshing', text: 'Chase: the login changed', technical: 'code: ITEM_LOGIN_REQUIRED' });
    expect(problemView({ kind: 'action', message: 'Saved fine', details: null }).technical).toBeNull();
  });
});
