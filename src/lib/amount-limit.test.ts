import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { AMOUNT_TOO_BIG, amountTooBig, asSentence, largeAmountQuestion, MAX_AMOUNT_CENTS } from './amount-limit';
import { money } from './format';

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sourceFiles(path);
    return /\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name) ? [path] : [];
  });
}

describe('the hand-typed amount limit (polish 2026-12-18 A1)', () => {
  it('takes exactly $100,000,000.00 and refuses a cent more, either sign', () => {
    expect(amountTooBig(MAX_AMOUNT_CENTS)).toBe(false);
    expect(amountTooBig(-MAX_AMOUNT_CENTS)).toBe(false);
    expect(amountTooBig(MAX_AMOUNT_CENTS + 1)).toBe(true);
    expect(amountTooBig(-(MAX_AMOUNT_CENTS + 1))).toBe(true);
    expect(AMOUNT_TOO_BIG).toBe('Amount must be $100,000,000 or less.');
  });

  it('is written down once: no form or action keeps its own $100,000,000 (Upcoming → Add did, QA D)', () => {
    const offenders = sourceFiles(join(process.cwd(), 'src')).filter(
      (file) => !file.endsWith('amount-limit.ts') && /\b100_000_000_00\b|\b10_000_000_000\b/.test(readFileSync(file, 'utf8')),
    );
    expect(offenders).toEqual([]);
  });
});

describe('the large-amount question and the refusal’s wording (QA 2026-12-18)', () => {
  it('asks the same way at $100,000.00 and $100,001.00, money in or out', () => {
    const at = largeAmountQuestion(100_000_00, money);
    const over = largeAmountQuestion(-100_001_00, money);
    expect(at).toEqual({ title: 'Save $100,000.00?', body: 'That’s a large amount. Check it before saving.', confirmLabel: 'Save $100,000.00' });
    expect(over.body).toBe(at.body);
    expect(over.title).toBe('Save $100,001.00?');
    // Every form asks with it; none words its own.
    for (const file of ['src/components/ManualEntryForm.tsx', 'src/components/UpcomingList.tsx']) {
      const text = readFileSync(join(process.cwd(), file), 'utf8');
      expect(text).toContain('confirm(largeAmountQuestion(');
      expect(text).not.toMatch(/large (expense|deposit|amount)\. Check/);
    }
  });

  it('ends a message with one stop', () => {
    expect(asSentence(AMOUNT_TOO_BIG)).toBe('Amount must be $100,000,000 or less.');
    expect(asSentence('Pick the date')).toBe('Pick the date.');
    expect(readFileSync(join(process.cwd(), 'src/components/AskTally.tsx'), 'utf8')).not.toContain('{p.missing}.');
  });
});
