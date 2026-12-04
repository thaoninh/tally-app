import { describe, expect, it } from 'vitest';
import { readGeminiAnswer } from './gemini-answer';

describe('readGeminiAnswer', () => {
  it('joins the parts of a finished answer', () => {
    expect(readGeminiAnswer({ candidates: [{ finishReason: 'STOP', content: { parts: [{ text: '### Today\n' }, { text: '* All quiet.' }] } }] })).toEqual({
      text: '### Today\n* All quiet.',
      cutOff: false,
    });
  });

  it('flags an answer Gemini stopped mid-sentence (bug #26)', () => {
    const reply = { candidates: [{ finishReason: 'MAX_TOKENS', content: { parts: [{ text: 'Mortgage rates: News outlets report climbing mortgage rates today. With' }] } }] };
    expect(readGeminiAnswer(reply)).toEqual({ text: 'Mortgage rates: News outlets report climbing mortgage rates today. With', cutOff: true });
  });

  it('leaves out thought summaries and copes with an empty reply', () => {
    expect(readGeminiAnswer({ candidates: [{ content: { parts: [{ text: 'thinking…', thought: true }, { text: 'Answer' }] } }] }).text).toBe('Answer');
    expect(readGeminiAnswer({})).toEqual({ text: '', cutOff: false });
  });
});
