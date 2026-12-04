import { describe, expect, it } from 'vitest';
import { buildJokePrompt, builtInJoke, BUILT_IN_JOKES, cleanJoke, lightHeadlines } from './jokes';
import type { NewsItem } from './news';

const item = (title: string): NewsItem => ({ title, link: 'https://example.com', source: null, publishedAt: null, tag: 'Market' });

describe('builtInJoke', () => {
  it('keeps one joke all day and moves on the next day', () => {
    expect(builtInJoke('2026-11-24')).toBe(builtInJoke('2026-11-24'));
    expect(builtInJoke('2026-11-25')).not.toBe(builtInJoke('2026-11-24'));
    expect(BUILT_IN_JOKES).toContain(builtInJoke('1969-12-31'));
  });
});

describe('joke prompt', () => {
  it('only passes light headlines along', () => {
    const news = [item('Pumpkin spice prices jump'), item('Storm floods coastal towns'), item('Senate votes on budget')];
    expect(lightHeadlines(news).map((n) => n.title)).toEqual(['Pumpkin spice prices jump']);
    const prompt = buildJokePrompt(news, '2026-11-24');
    expect(prompt).toContain('- Pumpkin spice prices jump');
    expect(prompt).not.toContain('Storm');
    expect(prompt).toContain('kid-friendly');
  });
});

describe('cleanJoke', () => {
  it('tidies one short joke and rejects anything else', () => {
    expect(cleanJoke('**Joke:** "Why did the pumpkin cross the road? To get to the pie stand!"')).toBe('Why did the pumpkin cross the road? To get to the pie stand!');
    expect(cleanJoke('Ha')).toBeNull();
    expect(cleanJoke('x'.repeat(300))).toBeNull();
    expect(cleanJoke('Why did the stock crash? Because of the war.')).toBeNull();
  });
});
