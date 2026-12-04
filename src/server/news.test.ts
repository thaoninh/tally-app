import { describe, expect, it } from 'vitest';
import { spendingDigest } from '@/lib/news';
import { parseYahooQuote } from '@/lib/quotes';
import { AI_DAILY_LIMIT } from './advice';
import type { AiPort } from './ai';
import { builtInJoke } from '@/lib/jokes';
import { dailyJoke, googleNewsUrl, newsBriefing, newsForFeed, portfolioWeek, yahooHeadlinesUrl } from './news';
import { testDb } from './test-db';

const rss = (title: string, date: string) =>
  `<rss><channel><item><title>${title}</title><link>https://example.com/${encodeURIComponent(title)}</link><pubDate>${date}</pubDate></item></channel></rss>`;

describe('newsForFeed', () => {
  it('asks Yahoo for each ticker and Google News for the market, and skips feeds that fail', async () => {
    const asked: string[] = [];
    const items = await newsForFeed(
      ['AAPL', 'BRK-B'],
      spendingDigest([], '2026-11-20', () => 'x'),
      async (url) => {
        asked.push(url);
        if (url.includes('BRK-B')) throw new Error('down');
        return url.includes('news.google.com') ? rss('Stocks slip', 'Fri, 20 Nov 2026 15:00:00 GMT') : rss('Apple news', 'Fri, 20 Nov 2026 10:00:00 GMT');
      },
      new Date('2026-11-20T18:00:00Z'),
    );
    expect(asked).toEqual([yahooHeadlinesUrl('AAPL'), yahooHeadlinesUrl('BRK-B'), googleNewsUrl('stock market today', 1)]);
    expect(googleNewsUrl('stock market today', 1)).toContain('q=stock%20market%20today%20when%3A1d');
    expect(items.map((i) => [i.tag, i.title])).toEqual([
      ['Market', 'Stocks slip'],
      ['AAPL', 'Apple news'],
    ]);
  });
});

describe('portfolioWeek', () => {
  it('adds up the week on your shares from week-long quotes', () => {
    const week = parseYahooQuote({ chart: { result: [{ meta: { symbol: 'VTI', regularMarketPrice: 110, chartPreviousClose: 100 } }] } })!;
    const holdings = [
      { symbol: 'VTI', name: 'VTI', shares: 10, valueCents: 110_000, quote: null, dayChangeCents: null },
      { symbol: 'XYZ', name: 'No price', shares: 1, valueCents: 5_000, quote: null, dayChangeCents: null },
    ];
    expect(portfolioWeek(holdings, new Map([['VTI', week]]))).toEqual({
      changeCents: 10_000,
      changePercent: 10,
      rows: [{ symbol: 'VTI', name: 'VTI', changePercent: 10, changeCents: 10_000 }],
    });
    expect(portfolioWeek(holdings, new Map())).toBeNull();
  });
});

describe('newsBriefing', () => {
  it('asks once a day unless refreshed, and shares the daily AI cap', async () => {
    const db = await testDb();
    let calls = 0;
    const ai: AiPort = { model: 'fake', suggest: async () => `Briefing ${++calls}` };
    const now = new Date('2026-11-20T18:00:00Z');
    const first = await newsBriefing(db, ai, 'prompt A', '2026-11-20', { now });
    expect(first).toMatchObject({ text: 'Briefing 1', cached: false, callsLeft: AI_DAILY_LIMIT - 1 });
    const again = await newsBriefing(db, ai, 'prompt B', '2026-11-20', { now });
    expect(again).toMatchObject({ text: 'Briefing 1', cached: true });
    const fresh = await newsBriefing(db, ai, 'prompt B', '2026-11-20', { now, refresh: true });
    expect(fresh).toMatchObject({ text: 'Briefing 2', cached: false, callsLeft: AI_DAILY_LIMIT - 2 });
    const nextDay = await newsBriefing(db, ai, 'prompt B', '2026-11-21', { now });
    expect(nextDay.text).toBe('Briefing 3');
    expect(calls).toBe(3);
  });
});

describe('dailyJoke', () => {
  const news = [{ title: 'Pumpkin pie sales soar', link: 'https://example.com', source: null, publishedAt: null, tag: 'Groceries' }];
  const now = new Date('2026-11-24T18:00:00Z');

  it('asks Gemini once a day and keeps its joke', async () => {
    const db = await testDb();
    const asked: string[] = [];
    const ai: AiPort = { model: 'fake', suggest: async (p) => (asked.push(p), 'Why did the pie go to school? To get a little crust-ier!') };
    expect(await dailyJoke(db, ai, news, '2026-11-24', now)).toEqual({ text: 'Why did the pie go to school? To get a little crust-ier!', fromNews: true });
    expect(await dailyJoke(db, ai, news, '2026-11-24', now)).toMatchObject({ fromNews: true });
    expect(asked).toHaveLength(1);
    expect(asked[0]).toContain('Pumpkin pie sales soar');
  });

  it('falls back to a built-in joke without Gemini, or when its answer fails, without using up the AI cap', async () => {
    const db = await testDb();
    expect(await dailyJoke(db, null, news, '2026-11-24', now)).toEqual({ text: builtInJoke('2026-11-24'), fromNews: false });
    let calls = 0;
    const failing: AiPort = { model: 'fake', suggest: async () => (calls++, Promise.reject(new Error('503'))) };
    expect(await dailyJoke(db, failing, news, '2026-11-24', now)).toEqual({ text: builtInJoke('2026-11-24'), fromNews: false });
    expect(await dailyJoke(db, failing, news, '2026-11-24', now)).toEqual({ text: builtInJoke('2026-11-24'), fromNews: false });
    expect(calls).toBe(1);
    const ai: AiPort = { model: 'fake', suggest: async () => 'Briefing' };
    expect((await newsBriefing(db, ai, 'p', '2026-11-24', { now })).callsLeft).toBe(AI_DAILY_LIMIT - 1);
  });
});
