import { describe, expect, it } from 'vitest';
import {
  buildNewsPrompt,
  decodeEntities,
  mergeNews,
  newsTopics,
  parseRss,
  spendingDigest,
  thingsToWatch,
  type NewsItem,
  type PortfolioDigest,
} from './news';
import type { Quote } from './quotes';
import type { ReportTxn } from './report';

const YAHOO = `<?xml version="1.0"?><rss><channel><title>VTI</title>
<item><description>x</description><link>https://www.fool.com/a/?.tsrc=rss</link><pubDate>Mon, 16 Nov 2026 13:44:00 +0000</pubDate><title>VOO vs. VTI: Which &amp; why</title></item>
<item><link>javascript:alert(1)</link><title>Bad link</title></item>
<item><link>https://example.com/no-title</link></item>
</channel></rss>`;

const GOOGLE = `<rss><channel><item><title>S&amp;P 500 slips again - Bloomberg.com</title><link>https://news.google.com/rss/articles/abc?oc=5</link><pubDate>Thu, 19 Nov 2026 20:00:00 GMT</pubDate><source url="https://www.bloomberg.com">Bloomberg.com</source></item>
<item><title><![CDATA[Egg prices &#8217;fall&#x27;]]></title><link>https://news.google.com/rss/articles/def</link></item></channel></rss>`;

describe('parseRss', () => {
  it('reads Yahoo items, keeps http links only, and names the site', () => {
    expect(parseRss(YAHOO, 'VTI')).toEqual([
      { title: 'VOO vs. VTI: Which & why', link: 'https://www.fool.com/a/?.tsrc=rss', source: 'fool.com', publishedAt: '2026-11-16T13:44:00.000Z', tag: 'VTI' },
    ]);
  });

  it('moves Google News publishers out of the title and handles CDATA and numeric entities', () => {
    const items = parseRss(GOOGLE, 'Market');
    expect(items[0]).toMatchObject({ title: 'S&P 500 slips again', source: 'Bloomberg.com', publishedAt: '2026-11-19T20:00:00.000Z' });
    expect(items[1]).toMatchObject({ title: 'Egg prices ’fall\'', source: null, publishedAt: null });
  });

  it('returns nothing for junk', () => {
    expect(parseRss('', 'X')).toEqual([]);
    expect(parseRss('<html>blocked</html>', 'X')).toEqual([]);
    expect(decodeEntities('a &bogus; b')).toBe('a &bogus; b');
  });
});

const item = (title: string, tag: string, publishedAt: string | null): NewsItem => ({ title, link: `https://x.com/${encodeURIComponent(title)}`, source: null, publishedAt, tag });

describe('mergeNews', () => {
  const now = new Date('2026-11-20T12:00:00Z');
  it('sorts newest first, drops duplicates, old stories and too many from one tag', () => {
    const merged = mergeNews(
      [
        [item('A1', 'AAPL', '2026-11-20T10:00:00Z'), item('A2', 'AAPL', '2026-11-19T10:00:00Z'), item('A3', 'AAPL', '2026-11-18T10:00:00Z')],
        [item('a1!', 'Market', '2026-11-20T11:00:00Z'), item('Old', 'Market', '2026-11-01T00:00:00Z'), item('M', 'Market', '2026-11-20T09:00:00Z')],
      ],
      { now, perTag: 2 },
    );
    expect(merged.map((m) => m.title)).toEqual(['a1!', 'M', 'A2', 'A3']);
  });
});

const t = (date: string, cents: number, categoryId: number | null, merchant = 'Shop', kind: 'income' | 'expense' = 'expense'): ReportTxn => ({
  id: 1,
  date,
  kind,
  area: 'personal',
  categoryId,
  accountId: 1,
  merchant,
  description: merchant,
  recurring: false,
  fixedCost: false,
  source: 'plaid',
  cents,
});

const names = (id: number | null) => (id === 1 ? 'Groceries' : id === 2 ? 'Dining' : id === 3 ? 'Home · Mortgage' : 'No category');

describe('spendingDigest', () => {
  // Eight usual weeks of $200 groceries, then a week with $300 groceries, $250 dining and a refund.
  const base = Array.from({ length: 8 }, (_, i) => t(`2026-${i < 3 ? '09' : '10'}-${String(i < 3 ? 25 + i : 1 + (i - 3) * 7).padStart(2, '0')}`, 20_000, 1));
  const rows = [
    ...base,
    t('2026-11-14', 30_000, 1, 'Whole Foods'),
    t('2026-11-19', 25_000, 2, 'Steakhouse'),
    t('2026-11-20', 4_000, 1, 'Cafe'),
    t('2026-11-20', -1_000, 1, 'Refund'),
    t('2026-11-16', 500_000, null, 'Payroll', 'income'),
  ];
  const d = spendingDigest(rows, '2026-11-20', names);

  it('adds up today and yesterday, refunds included', () => {
    expect(d.today).toEqual({ spentCents: 3_000, count: 1, biggest: { name: 'Cafe', cents: 4_000 } });
    expect(d.yesterday).toEqual({ spentCents: 25_000, count: 1, biggest: { name: 'Steakhouse', cents: 25_000 } });
  });

  it('compares the last 7 days with the 8 weeks before', () => {
    expect(d.week).toMatchObject({ from: '2026-11-14', to: '2026-11-20', spentCents: 58_000, incomeCents: 500_000, usualCents: 20_000 });
    expect(d.week.categories).toEqual([
      { name: 'Groceries', cents: 33_000, usualCents: 20_000, variableCents: 33_000, usualVariableCents: 20_000 },
      { name: 'Dining', cents: 25_000, usualCents: 0, variableCents: 25_000, usualVariableCents: 0 },
    ]);
    expect(d.week.biggest.map((b) => b.name)).toEqual(['Whole Foods', 'Steakhouse', 'Cafe']);
  });

  it('flags spending above a usual week and a category well above its usual', () => {
    const watch = thingsToWatch(d, null, []);
    expect(watch[0]).toMatchObject({ tone: 'warn', title: 'Spending is 190% above a usual week' });
    expect(watch.map((w) => w.title)).toContain('Dining: $250 this week');
    expect(watch.map((w) => w.title)).not.toContain('Groceries: $330 this week');
    // A mortgage payment or subscription renewal that fell due this week is not a spike.
    const bill = { ...t('2026-11-18', 250_000, 3, 'Mortgage'), recurring: true, fixedCost: true };
    const billWeek = spendingDigest([bill], '2026-11-20', names);
    expect(thingsToWatch(billWeek, null, []).map((w) => w.title)).toEqual([]);
    const mixed = spendingDigest([bill, t('2026-11-19', 30_000, 3, 'Plumber')], '2026-11-20', names);
    expect(thingsToWatch(mixed, null, [])[0]).toMatchObject({
      title: 'Home · Mortgage: $300 this week',
      detail: 'More than you usually spend on this in a week, not counting $2,500 of regular bills.',
    });
    const unfiled = spendingDigest([t('2026-11-20', 50_000, null)], '2026-11-20', names);
    expect(thingsToWatch(unfiled, null, [])).toEqual([]);
  });

  it('searches the market and the top spending topics, with mortgages as rates', () => {
    expect(newsTopics(d)).toEqual([
      { tag: 'Market', query: 'stock market today' },
      { tag: 'Groceries', query: 'Groceries prices' },
      { tag: 'Dining', query: 'Dining prices' },
    ]);
    const m = spendingDigest([t('2026-11-20', 300_000, 3)], '2026-11-20', names);
    expect(newsTopics(m)[1]).toEqual({ tag: 'Mortgage', query: 'mortgage rates' });
  });
});

const q = (symbol: string, changePercent: number): Quote => ({
  symbol,
  name: null,
  price: 100,
  previousClose: 100 / (1 + changePercent / 100),
  change: 100 - 100 / (1 + changePercent / 100),
  changePercent,
  currency: 'USD',
  marketTime: null,
  marketOpen: false,
});

describe('thingsToWatch on investments and bills', () => {
  const quiet = spendingDigest([], '2026-11-20', names);
  const portfolio: PortfolioDigest = {
    valueCents: 10_000_000,
    day: { changeCents: -100_000, changePercent: -1, priced: 2 },
    week: { changeCents: -500_000, changePercent: -4.8, rows: [] },
    holdings: [
      { symbol: 'NVDA', name: 'NVIDIA Corp', shares: 600, valueCents: 6_000_000, quote: q('NVDA', -4.2), dayChangeCents: -263_000 },
      { symbol: 'VTI', name: 'Vanguard Total Stock Market ETF', shares: 400, valueCents: 4_000_000, quote: q('VTI', 0.5), dayChangeCents: 20_000 },
    ],
  };

  it('notes big moves, a concentrated stock, a bad week and bills due', () => {
    const watch = thingsToWatch(quiet, portfolio, [
      { label: 'Rent', date: '2026-12-01', amountCents: -250_000 },
      { label: 'Paycheck', date: '2026-11-25', amountCents: 400_000 },
    ]);
    expect(watch[3]!.detail).toBe('Rent $2,500 (Dec 1).');
    const titles = watch.map((w) => w.title);
    expect(titles).toEqual([
      'NVDA moved -4.2% today',
      'NVDA is 60% of your priced investments',
      'Investments down 4.8% this week',
      '$2,500 in bills expected in the next 7 days',
    ]);
  });

  it('lists only moves that changed your money, three at most, and names the rest in one line', () => {
    const h = (symbol: string, move: number, dayChangeCents: number) => ({ symbol, name: 'Index fund', shares: 1, valueCents: 1_000_000, quote: q(symbol, move), dayChangeCents });
    const crash = {
      ...portfolio,
      week: null,
      holdings: [h('AAA', -8, -800_000), h('BBB', -14, -30_000), h('CCC', -5, -20_000), h('DDD', -10, -15_000), h('TINY', -5, -100), h('CALM', -1, -50_000)],
    };
    const watch = thingsToWatch(quiet, crash, []);
    expect(watch.map((w) => w.title)).toEqual([
      'AAA moved -8.0% today',
      'BBB moved -14.0% today',
      'CCC moved -5.0% today',
      '1 more of your holdings moved 3% or more today',
    ]);
    expect(watch[3]!.detail).toBe('DDD -10.0%.');
  });

  it('does not call a broad index fund concentrated', () => {
    const indexOnly = { ...portfolio, week: null, holdings: [portfolio.holdings[1]!] };
    expect(thingsToWatch(quiet, indexOnly, [])).toEqual([]);
  });

  it('builds a prompt with totals, tickers and headlines only', () => {
    const prompt = buildNewsPrompt(quiet, portfolio, [item('Chips rally', 'NVDA', null)], '2026-11-20');
    expect(prompt).toContain('NVDA (NVIDIA Corp): $60000, today -4.2%');
    expect(prompt).toContain('- [NVDA] Chips rally');
    expect(prompt).toContain('"What to watch"');
    expect(prompt).not.toContain('This year');
    const withYear = buildNewsPrompt(quiet, portfolio, [], '2026-11-20', ['## This year (2026-01-01 to 2026-11-20)', 'Spent $100.']);
    expect(withYear).toContain('"This year"');
    expect(withYear).toContain('## This year (2026-01-01 to 2026-11-20)\nSpent $100.');
  });
});
