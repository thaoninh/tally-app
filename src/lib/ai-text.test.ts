import { describe, expect, it } from 'vitest';
import { parseAiText, parseInline } from './ai-text';

describe('parseInline', () => {
  it('splits bold and italic runs', () => {
    expect(parseInline('**Zero spending:** You logged $0 and *nothing* else')).toEqual([
      { text: 'Zero spending:', bold: true },
      { text: ' You logged $0 and ' },
      { text: 'nothing', italic: true },
      { text: ' else' },
    ]);
  });

  it('leaves lone stars and math alone', () => {
    expect(parseInline('2 * 3 = 6 and a * star')).toEqual([{ text: '2 * 3 = 6 and a * star' }]);
    expect(parseInline('snake_case_name')).toEqual([{ text: 'snake_case_name' }]);
  });
});

describe('parseAiText', () => {
  it('turns a Gemini briefing into headings and lists', () => {
    const text = [
      '### Today',
      '* **Zero spending:** You logged $0 today.',
      '* **Portfolio dip:** Down 3.4%.',
      '',
      '### This week',
      '- Spent $1,858',
      '  against $50 income.',
    ].join('\n');
    expect(parseAiText(text)).toEqual([
      { kind: 'heading', content: [{ text: 'Today' }] },
      {
        kind: 'list',
        ordered: false,
        items: [
          [{ text: 'Zero spending:', bold: true }, { text: ' You logged $0 today.' }],
          [{ text: 'Portfolio dip:', bold: true }, { text: ' Down 3.4%.' }],
        ],
      },
      { kind: 'heading', content: [{ text: 'This week' }] },
      { kind: 'list', ordered: false, items: [[{ text: 'Spent $1,858' }, { text: ' ' }, { text: 'against $50 income.' }]] },
    ]);
  });

  it('treats a bold-only line as a heading and keeps numbered lists and paragraphs', () => {
    expect(parseAiText('**What to watch**\n1. Rent\n2) Card bill\n\nPlain text\nstill same paragraph')).toEqual([
      { kind: 'heading', content: [{ text: 'What to watch' }] },
      { kind: 'list', ordered: true, items: [[{ text: 'Rent' }], [{ text: 'Card bill' }]] },
      { kind: 'paragraph', content: [{ text: 'Plain text still same paragraph' }] },
    ]);
  });

  it('starts a new list when bullets switch to numbers', () => {
    const blocks = parseAiText('* a\n1. b');
    expect(blocks.map((b) => b.kind === 'list' && b.ordered)).toEqual([false, true]);
  });
});
