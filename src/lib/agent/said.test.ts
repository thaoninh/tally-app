import { describe, expect, it } from 'vitest';
import { ALREADY_IN_ANSWER, figures, normalized, repeatedParagraphs, repeatFilter, restates, withoutRepeats, withoutSaid } from './said';

const S = 'Assets $9,000.00 (cash) − liabilities $1,200.00 (credit cards) = net worth $7,800.00, as of Dec 4, 2026, from your account balances.';
const COFFEE =
  'Transactions with “coffee” in the name: $149.54 out (12). The Coffee category, as Cash flow counts it: $135.41 out (10). ' +
  'The difference is $14.13: Coffee beans $24.13 out (Groceries) has the words but is filed elsewhere; Starbucks $10.00 out is in Coffee without the words.';

describe('sentences Tally says once (polish 2026-12-18 A4, QA F2)', () => {
  it('keeps the first and drops exact repeats, tidying what is left', () => {
    expect(withoutRepeats(`${S}\n\n${S} You’re on track.`, [S])).toBe(`${S}\n\nYou’re on track.`);
    expect(withoutRepeats(`${S}\n\nSpending is up.\n\n${S}\n\nBills are due.`, [S])).toBe(`${S}\n\nSpending is up.\n\nBills are due.`);
    expect(withoutRepeats(`One. ${S}`, [S])).toBe(`One. ${S}`);
    expect(withoutRepeats('Nothing said.', [S])).toBe('Nothing said.');
  });

  it('drops Gemini’s copy written with bold figures, straight quotes and a plain minus (what staging showed)', () => {
    const bold = 'Assets **$9,000.00** (cash) - liabilities **$1,200.00** (credit cards) = net worth **$7,800.00**, as of Dec 4, 2026, from your account balances.';
    expect(withoutRepeats(`${S}\n\n${bold}\n\nYou’re saving about a third of what comes in.`, [S])).toBe(`${S}\n\nYou’re saving about a third of what comes in.`);
    const straight = COFFEE.replace(/[“”]/g, '"').replace('$149.54', '**$149.54**');
    const answer = `${COFFEE}\n\n${straight}\n\nMost of it was Blue Bottle.`;
    expect(withoutRepeats(answer, [COFFEE])).toBe(`${COFFEE}\n\nMost of it was Blue Bottle.`);
    expect(repeatedParagraphs(withoutRepeats(answer, [COFFEE]))).toEqual([]);
  });

  it('drops a sentence that gives Tally’s figures again in other words, and keeps one with its own', () => {
    const answer = `${S}\n\nYour assets are **$9,000** and you owe $1,200.00, so your net worth is $7,800.00. That’s up from $7,100.00 in November.`;
    expect(withoutRepeats(answer, [S])).toBe(`${S}\n\nThat’s up from $7,100.00 in November.`);
    // One figure alone is a key number, not a restated paragraph.
    expect(withoutRepeats(`${S}\n\nNet worth is **$7,800.00**.`, [S])).toBe(`${S}\n\nNet worth is **$7,800.00**.`);
  });

  it('drops Gemini’s restatement written before Tally’s own copy, keeping Tally’s', () => {
    const before = 'Assets **$9,000.00** (cash) - liabilities $1,200.00 (credit cards) = net worth $7,800.00.';
    expect(withoutRepeats(`${before}\n\n${S}\n\nKeep it up.`, [S])).toBe(`${S}\n\nKeep it up.`);
  });

  it('reads figures as cents, without compact ones', () => {
    expect([...figures('$7,800 and $7,800.00 and $1.5 and $190K and $1.2M')]).toEqual([780_000, 150]);
  });

  it('treats markup, quotes and dashes alike', () => {
    expect(normalized('**Assets** “coffee” − *x*.')).toBe(normalized('Assets "coffee" - x'));
    expect(restates('Yes.', S)).toBe(false);
  });
});

describe('the streaming filter (QA 2026-12-18 F2: never shown twice, even while it streams)', () => {
  const stream = (chunks: string[], said: string[]) => {
    const f = repeatFilter(said);
    return chunks.map((c) => f.push(c)).join('') + f.flush();
  };

  it('holds back a sentence until it ends, then leaves out a restatement', () => {
    const f = repeatFilter([S]);
    expect(f.push('Assets **$9,000.00** (cash) - liabilities **$1,2')).toBe('');
    expect(f.push('00.00** (credit cards) = net worth **$7,800.00**.\n\nYou’re saving')).toBe('\n\n');
    expect(f.flush()).toBe('You’re saving');
  });

  it('passes everything else through unchanged', () => {
    const text = 'You spent **$727.50** in November, mostly on a flight. Groceries were $247.50.\n\n- Travel $480.00\n- Groceries $247.50';
    expect(stream(text.match(/.{1,7}/gs)!, [S])).toBe(text);
  });

  it('follows sentences said after it started', () => {
    const said: string[] = [];
    const f = repeatFilter(said);
    expect(f.push('Transactions with "coffee" in the name: **$149.54** out (12')).toBe('');
    said.push(COFFEE);
    expect(f.push('). Blue Bottle was most of it.')).toBe('');
    expect(f.flush()).toBe('Blue Bottle was most of it.');
  });
});

describe('facts as Gemini gets them', () => {
  it('never carry one of Tally’s sentences, only a pointer and the figures', () => {
    const facts = { netWorthToday: S, monthlyIncome: '$5,000.00', nested: [{ line: COFFEE }] };
    expect(withoutSaid(facts, [S, COFFEE])).toEqual({ netWorthToday: ALREADY_IN_ANSWER, monthlyIncome: '$5,000.00', nested: [{ line: ALREADY_IN_ANSWER }] });
    expect(withoutSaid(facts, [])).toBe(facts);
    expect(JSON.stringify(withoutSaid(facts, [S, COFFEE]))).not.toContain('= net worth');
  });
});
