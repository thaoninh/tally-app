import { desc, eq } from 'drizzle-orm';
import { createHash } from 'node:crypto';
import type { Db } from '@/db';
import { aiSuggestions } from '@/db/schema';
import { buildJokePrompt, builtInJoke, cleanJoke } from '@/lib/jokes';
import { categoryLabel } from '@/lib/categories';
import { todayIso } from '@/lib/format';
import {
  BASELINE_WEEKS,
  buildNewsPrompt,
  daysBefore,
  mergeNews,
  newsTopics,
  parseRss,
  spendingDigest,
  thingsToWatch,
  type NewsItem,
  type PortfolioDigest,
  type PortfolioWeek,
  type SpendingDigest,
} from '@/lib/news';
import { parseYahooQuote, type Quote } from '@/lib/quotes';
import { yearOutlook, yearPromptLines, yearReview, type YearOutlook, type YearReview } from '@/lib/year';
import { AI_DAILY_LIMIT, aiCallsInLastDay, BUILT_IN_MODEL } from './advice';
import type { AiPort } from './ai';
import { aiState, forBrowser } from './ai-requests';
import { countedTransactions, listCategories } from './data';
import { upcomingPredictions } from './predictions';
import { investmentWatch, type QuoteSource } from './quotes';

/** Seconds a news feed is reused before asking the publisher again. */
const NEWS_TTL_S = 30 * 60;
/** Tickers whose headlines are fetched: your biggest holdings and the top of your watchlist. */
const NEWS_HOLDINGS = 6;
const NEWS_WATCHLIST = 3;

export type FeedFetch = (url: string) => Promise<string>;

const defaultFeedFetch: FeedFetch = async (url) => {
  const response = await fetch(url, {
    headers: { 'user-agent': 'Mozilla/5.0 (Tally)' },
    signal: AbortSignal.timeout(6000),
    next: { revalidate: NEWS_TTL_S },
  } as RequestInit);
  if (!response.ok) throw new Error(`news feed answered ${response.status}`);
  return response.text();
};

export const yahooHeadlinesUrl = (symbol: string) =>
  `https://feeds.finance.yahoo.com/rss/2.0/headline?s=${encodeURIComponent(symbol)}&region=US&lang=en-US`;

export const googleNewsUrl = (query: string, days = 1) =>
  `https://news.google.com/rss/search?q=${encodeURIComponent(`${query} when:${days}d`)}&hl=en-US&gl=US&ceid=US:en`;

/** Quotes over the last five trading days: Yahoo's `chartPreviousClose` is then last week's close. */
export const yahooWeekQuotes = (fetchImpl: typeof fetch = fetch): QuoteSource => yahooRangeQuotes('5d', fetchImpl);

/** Quotes since January 1: Yahoo's `chartPreviousClose` is then last year's final close. */
export const yahooYearQuotes = (fetchImpl: typeof fetch = fetch): QuoteSource => yahooRangeQuotes('ytd', fetchImpl);

function yahooRangeQuotes(range: '5d' | 'ytd', fetchImpl: typeof fetch): QuoteSource {
  return async (symbol) => {
    const url = new URL(`https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}`);
    url.searchParams.set('range', range);
    url.searchParams.set('interval', '1d');
    const response = await fetchImpl(url, {
      headers: { 'user-agent': 'Mozilla/5.0 (Tally)' },
      signal: AbortSignal.timeout(6000),
      next: { revalidate: NEWS_TTL_S },
    } as RequestInit);
    if (!response.ok) return null;
    return parseYahooQuote(await response.json());
  };
}

/** How your positions moved since last week's close. Null when nothing could be priced. */
export function portfolioWeek(holdings: PortfolioDigest['holdings'], weekQuotes: Map<string, Quote>): PortfolioWeek | null {
  const rows = holdings.flatMap((h) => {
    const q = weekQuotes.get(h.symbol);
    if (!q) return [];
    const changeCents = h.shares > 0 ? Math.round(h.shares * q.change * 100) : Math.round((h.valueCents * q.change) / q.price);
    return [{ symbol: h.symbol, name: h.name, changePercent: q.changePercent, changeCents }];
  });
  if (rows.length === 0) return null;
  const changeCents = rows.reduce((s, r) => s + r.changeCents, 0);
  const now = holdings.filter((h) => weekQuotes.has(h.symbol)).reduce((s, h) => s + h.valueCents, 0);
  const before = now - changeCents;
  return { changeCents, changePercent: before > 0 ? (changeCents / before) * 100 : 0, rows: rows.sort((a, b) => Math.abs(b.changePercent) - Math.abs(a.changePercent)) };
}

/** Today and this week of spending, from the same counted transactions as Cash flow. */
export async function spendingForFeed(db: Db, today = todayIso()): Promise<SpendingDigest> {
  const [rows, categories] = await Promise.all([
    countedTransactions(db, daysBefore(today, 6 + BASELINE_WEEKS * 7), today),
    listCategories(db),
  ]);
  const byId = new Map(categories.map((c) => [c.id, c]));
  const nameOf = (id: number | null) => {
    const c = id === null ? undefined : byId.get(id);
    return c ? categoryLabel(c, byId) : 'No category';
  };
  return spendingDigest(rows, today, nameOf);
}

/** Your holdings with today's and this week's moves. Null when you hold nothing with a price. */
export async function portfolioForFeed(
  db: Db,
  userId: string,
  weekSource: QuoteSource = yahooWeekQuotes(),
  yearSource: QuoteSource = yahooYearQuotes(),
): Promise<{ portfolio: PortfolioDigest | null; watchlist: string[]; year: PortfolioWeek | null }> {
  const watch = await investmentWatch(db, userId);
  const holdings = watch.holdings.rows.filter((h) => h.valueCents > 0).sort((a, b) => b.valueCents - a.valueCents);
  const watchlist = watch.watchlist.map((w) => w.symbol);
  if (holdings.length === 0) return { portfolio: null, watchlist, year: null };
  const weekQuotes = new Map<string, Quote>();
  const yearQuotes = new Map<string, Quote>();
  await Promise.all(
    holdings.slice(0, 15).flatMap((h) => [
      weekSource(h.symbol)
        .catch(() => null)
        .then((q) => q && weekQuotes.set(h.symbol, q)),
      yearSource(h.symbol)
        .catch(() => null)
        .then((q) => q && yearQuotes.set(h.symbol, q)),
    ]),
  );
  return {
    // Since January 1 on today's shares, like the Investments page's YTD (buys and sells don't count).
    year: portfolioWeek(holdings, yearQuotes),
    portfolio: {
      valueCents: holdings.reduce((s, h) => s + h.valueCents, 0),
      day: { changeCents: watch.holdings.total.dayChangeCents, changePercent: watch.holdings.total.changePercent, priced: watch.holdings.total.priced },
      week: portfolioWeek(holdings, weekQuotes),
      holdings,
    },
    watchlist,
  };
}

/**
 * Headlines for you: your biggest holdings and watchlist (Yahoo Finance), the market and your top
 * spending topics (Google News). A feed that fails is just left out.
 */
export async function newsForFeed(symbols: string[], spending: SpendingDigest, fetchFeed: FeedFetch = defaultFeedFetch, now = new Date()): Promise<NewsItem[]> {
  const feeds = [
    ...symbols.map((s) => ({ url: yahooHeadlinesUrl(s), tag: s })),
    ...newsTopics(spending).map((t) => ({ url: googleNewsUrl(t.query, t.tag === 'Market' ? 1 : 7), tag: t.tag })),
  ];
  const lists = await Promise.all(feeds.map(async (f) => parseRss(await fetchFeed(f.url).catch(() => ''), f.tag)));
  return mergeNews(lists, { now });
}

/** This year so far next to the same days last year, from the same counted transactions as Reports. */
export async function yearForFeed(db: Db, today = todayIso()): Promise<{ review: YearReview; outlook: YearOutlook }> {
  const [rows, categories] = await Promise.all([countedTransactions(db, `${Number(today.slice(0, 4)) - 1}-01-01`, today), listCategories(db)]);
  const byId = new Map(categories.map((c) => [c.id, c]));
  const nameOf = (id: number | null) => {
    const c = id === null ? undefined : byId.get(id);
    return c ? categoryLabel(c, byId) : 'No category';
  };
  const review = yearReview(rows, today, nameOf);
  return { review, outlook: yearOutlook(review) };
}

/** Everything the News feed page shows. */
export async function newsFeed(db: Db, userId: string, today = todayIso()) {
  const [spending, { portfolio, watchlist, year: investmentsYear }, upcoming, year] = await Promise.all([
    spendingForFeed(db, today),
    portfolioForFeed(db, userId).catch((error) => {
      console.error('News feed: prices failed', error);
      return { portfolio: null, watchlist: [] as string[], year: null };
    }),
    upcomingPredictions(db, 7, today).catch(() => []),
    yearForFeed(db, today),
  ]);
  const symbols = [...new Set([...(portfolio?.holdings.slice(0, NEWS_HOLDINGS).map((h) => h.symbol) ?? []), ...watchlist.slice(0, NEWS_WATCHLIST)])];
  const news = await newsForFeed(symbols, spending);
  return {
    today,
    spending,
    portfolio,
    watch: thingsToWatch(spending, portfolio, upcoming.map((u) => ({ label: u.label, date: u.date, amountCents: u.amountCents }))),
    news,
    year: { ...year, investments: investmentsYear },
  };
}
export type NewsFeedData = Awaited<ReturnType<typeof newsFeed>>;

export type Briefing = { text: string; cached: boolean; createdAt: Date; callsLeft: number };

/**
 * A short AI-written briefing on today's feed. The saved one is reused while the numbers and
 * headlines are the same; it shares the daily AI cap with the cash flow ideas.
 */
/** The ai_suggestions / ai_requests topic of a day's briefing. */
export const newsTopic = (today: string) => `news:${today}`;

/** Today's saved briefing, if Gemini has written one. Kept for the day even when a headline changes, to save calls. */
export async function savedNewsBriefing(db: Db, today: string, now = new Date()): Promise<Briefing | null> {
  const [saved] = await db.select().from(aiSuggestions).where(eq(aiSuggestions.topic, newsTopic(today))).orderBy(desc(aiSuggestions.createdAt)).limit(1);
  if (!saved) return null;
  const callsLeft = Math.max(0, AI_DAILY_LIMIT - (await aiCallsInLastDay(db, now)));
  return { text: saved.content, cached: true, createdAt: saved.createdAt, callsLeft };
}

export async function newsBriefing(db: Db, ai: AiPort, prompt: string, today: string, options: { refresh?: boolean; now?: Date } = {}): Promise<Briefing> {
  const now = options.now ?? new Date();
  const topic = newsTopic(today);
  const fingerprint = createHash('sha256').update(prompt).digest('hex').slice(0, 40);
  if (!options.refresh) {
    const saved = await savedNewsBriefing(db, today, now);
    if (saved) return saved;
  }
  const callsLeft = Math.max(0, AI_DAILY_LIMIT - (await aiCallsInLastDay(db, now)));
  if (callsLeft === 0) throw new Error(`The daily limit of ${AI_DAILY_LIMIT} AI suggestions was reached. Try again tomorrow, or copy the prompt into another AI app.`);
  const text = await ai.suggest(prompt);
  await db.insert(aiSuggestions).values({ topic, fingerprint, content: text, model: ai.model, createdAt: now });
  return { text, cached: false, createdAt: now, callsLeft: callsLeft - 1 };
}

/** The prompt for today's briefing. */
export async function newsPrompt(db: Db, userId: string, today = todayIso()) {
  const feed = await newsFeed(db, userId, today);
  const { review, outlook, investments } = feed.year;
  return buildNewsPrompt(feed.spending, feed.portfolio, feed.news, today, yearPromptLines(review, outlook, investments?.changePercent ?? null));
}

export type Joke = { text: string; fromNews: boolean };

/**
 * Today's kid-friendly joke. Gemini writes one a day from the lighter headlines when it is set up;
 * otherwise, or when its answer doesn't pass {@link cleanJoke}, a built-in joke is used. Either way
 * the day's joke is saved, so Gemini is asked at most once a day.
 */
/** Where a day's briefing stands: being written, failed, or saved. */
export async function newsBriefingState(db: Db, today = todayIso()) {
  return forBrowser(await aiState(db, newsTopic(today), () => savedNewsBriefing(db, today)));
}

/** The ai_suggestions / ai_requests topic of a day's joke. */
export const jokeTopic = (today: string) => `joke:${today}`;

/** The day's joke if one was saved, without asking Gemini. */
export async function savedJoke(db: Db, today: string): Promise<Joke | null> {
  const [saved] = await db.select().from(aiSuggestions).where(eq(aiSuggestions.topic, jokeTopic(today))).orderBy(desc(aiSuggestions.createdAt)).limit(1);
  return saved ? { text: saved.content, fromNews: saved.model !== BUILT_IN_MODEL } : null;
}

export async function dailyJoke(db: Db, ai: AiPort | null, news: NewsItem[], today: string, now = new Date()): Promise<Joke> {
  const topic = jokeTopic(today);
  const saved = await savedJoke(db, today);
  if (saved) return saved;
  if (!ai) return { text: builtInJoke(today), fromNews: false };
  if ((await aiCallsInLastDay(db, now)) >= AI_DAILY_LIMIT) return { text: builtInJoke(today), fromNews: false };
  const prompt = buildJokePrompt(news, today);
  const joke = await ai.suggest(prompt).then(cleanJoke, (error) => {
    console.error('Daily joke: Gemini failed', error instanceof Error ? error.message : error);
    return null;
  });
  const text = joke ?? builtInJoke(today);
  const model = joke ? ai.model : BUILT_IN_MODEL;
  await db.insert(aiSuggestions).values({ topic, fingerprint: createHash('sha256').update(prompt).digest('hex').slice(0, 40), content: text, model, createdAt: now });
  return { text, fromNews: joke !== null };
}

