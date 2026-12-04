import { shortDate } from './format';
import type { HoldingMove } from './quotes';
import type { ReportTxn } from './report';

/** One headline from a news feed. */
export type NewsItem = {
  title: string;
  link: string;
  /** The publisher, e.g. "Bloomberg.com". */
  source: string | null;
  /** ISO time, or null when the feed didn't say. */
  publishedAt: string | null;
  /** Why it's in your feed: a ticker you hold, "Market", or a spending topic. */
  tag: string;
};

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };

/** Turns `&amp;`, `&#39;` and `&#x2019;` back into characters. */
export function decodeEntities(text: string): string {
  return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, code: string) => {
    if (code[0] === '#') {
      const n = code[1] === 'x' || code[1] === 'X' ? parseInt(code.slice(2), 16) : parseInt(code.slice(1), 10);
      return Number.isFinite(n) && n > 0 && n < 0x110000 ? String.fromCodePoint(n) : whole;
    }
    return ENTITIES[code.toLowerCase()] ?? whole;
  });
}

function tagText(block: string, tag: string): string | null {
  const m = block.match(new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)</${tag}>`, 'i'));
  if (!m) return null;
  const raw = m[1]!.replace(/^\s*<!\[CDATA\[([\s\S]*?)\]\]>\s*$/, '$1');
  const text = decodeEntities(raw.replace(/<[^>]+>/g, '')).replace(/\s+/g, ' ').trim();
  return text || null;
}

/**
 * Reads the items out of an RSS 2.0 feed (Yahoo Finance, Google News). Items without a title or an
 * http(s) link are skipped. Google News puts " - Publisher" at the end of titles; that is moved
 * into `source`.
 */
export function parseRss(xml: string, tag: string): NewsItem[] {
  const items: NewsItem[] = [];
  for (const m of xml.matchAll(/<item(?:\s[^>]*)?>([\s\S]*?)<\/item>/gi)) {
    const block = m[1]!;
    let title = tagText(block, 'title');
    const link = tagText(block, 'link');
    if (!title || !link || !/^https?:\/\//i.test(link)) continue;
    let source = tagText(block, 'source');
    if (source && title.endsWith(` - ${source}`)) title = title.slice(0, -(source.length + 3)).trim();
    source ??= hostOf(link);
    const date = tagText(block, 'pubDate');
    const time = date ? Date.parse(date) : NaN;
    items.push({ title, link, source, publishedAt: Number.isFinite(time) ? new Date(time).toISOString() : null, tag });
  }
  return items;
}

function hostOf(link: string): string | null {
  try {
    const host = new URL(link).hostname.replace(/^www\./, '');
    return host === 'news.google.com' ? null : host;
  } catch {
    return null;
  }
}

/**
 * The feed you see: newest first, the same story only once (by title), at most `perTag` from any one
 * tag so one busy ticker doesn't crowd out the rest, and nothing older than `maxAgeDays`.
 */
export function mergeNews(lists: NewsItem[][], options: { now: Date; perTag?: number; max?: number; maxAgeDays?: number }): NewsItem[] {
  const { now, perTag = 3, max = 24, maxAgeDays = 7 } = options;
  const oldest = now.getTime() - maxAgeDays * 86_400_000;
  const seen = new Set<string>();
  const perTagCount = new Map<string, number>();
  const all = lists
    .flat()
    .filter((i) => !i.publishedAt || Date.parse(i.publishedAt) >= oldest)
    .sort((a, b) => (b.publishedAt ?? '').localeCompare(a.publishedAt ?? ''));
  const out: NewsItem[] = [];
  for (const item of all) {
    const key = item.title.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
    if (seen.has(key)) continue;
    const n = perTagCount.get(item.tag) ?? 0;
    if (n >= perTag) continue;
    seen.add(key);
    perTagCount.set(item.tag, n + 1);
    out.push(item);
    if (out.length >= max) break;
  }
  return out;
}

const DAY = 86_400_000;
const toTime = (iso: string) => Date.parse(`${iso}T00:00:00Z`);
export const daysBefore = (iso: string, days: number) => new Date(toTime(iso) - days * DAY).toISOString().slice(0, 10);

/** Weeks before this one that "your usual week" is averaged over. */
export const BASELINE_WEEKS = 8;

export type NamedCents = { name: string; cents: number };
export type CategoryWeek = NamedCents & {
  usualCents: number;
  /** The part not marked recurring or fixed (bills that simply fell due this week aren't a spike). */
  variableCents: number;
  usualVariableCents: number;
};

/** What your money did today, yesterday and over the last seven days, next to a usual week. */
export type SpendingDigest = {
  today: { spentCents: number; count: number; biggest: NamedCents | null };
  yesterday: { spentCents: number; count: number; biggest: NamedCents | null };
  week: {
    from: string;
    to: string;
    spentCents: number;
    incomeCents: number;
    /** Average spending per 7 days over the {@link BASELINE_WEEKS} weeks before. */
    usualCents: number;
    /** Spending categories this week, biggest first, each with its usual week. */
    categories: CategoryWeek[];
    /** The largest single charges this week. */
    biggest: (NamedCents & { date: string })[];
  };
};

/**
 * The numbers behind the News feed's "Today" and "This week". `rows` are counted transactions (the
 * same ones Cash flow adds up) from at least {@link BASELINE_WEEKS}+1 weeks back; `nameOf` names a
 * category. Spending is money out minus refunds, like everywhere else in Tally.
 */
export function spendingDigest(rows: ReportTxn[], today: string, nameOf: (categoryId: number | null) => string): SpendingDigest {
  const weekFrom = daysBefore(today, 6);
  const baseFrom = daysBefore(weekFrom, BASELINE_WEEKS * 7);
  const yesterday = daysBefore(today, 1);
  const expenses = rows.filter((r) => r.kind === 'expense');

  const day = (date: string) => {
    const these = expenses.filter((r) => r.date === date);
    const charges = these.filter((r) => r.cents > 0).sort((a, b) => b.cents - a.cents);
    return {
      spentCents: these.reduce((s, r) => s + r.cents, 0),
      count: charges.length,
      biggest: charges[0] ? { name: charges[0].merchant, cents: charges[0].cents } : null,
    };
  };

  const inWeek = (r: ReportTxn) => r.date >= weekFrom && r.date <= today;
  const inBase = (r: ReportTxn) => r.date >= baseFrom && r.date < weekFrom;
  const week = expenses.filter(inWeek);
  const base = expenses.filter(inBase);

  const byCategory = (list: ReportTxn[]) => {
    const m = new Map<number | null, number>();
    for (const r of list) m.set(r.categoryId, (m.get(r.categoryId) ?? 0) + r.cents);
    return m;
  };
  const variable = (r: ReportTxn) => !r.recurring && !r.fixedCost;
  const weekCats = byCategory(week);
  const baseCats = byCategory(base);
  const weekVar = byCategory(week.filter(variable));
  const baseVar = byCategory(base.filter(variable));
  const usual = (m: Map<number | null, number>, id: number | null) => Math.round((m.get(id) ?? 0) / BASELINE_WEEKS);
  const categories = [...weekCats.entries()]
    .filter(([, cents]) => cents > 0)
    .sort((a, b) => b[1] - a[1])
    .map(([id, cents]) => ({
      name: nameOf(id),
      cents,
      usualCents: usual(baseCats, id),
      variableCents: weekVar.get(id) ?? 0,
      usualVariableCents: usual(baseVar, id),
    }));

  return {
    today: day(today),
    yesterday: day(yesterday),
    week: {
      from: weekFrom,
      to: today,
      spentCents: week.reduce((s, r) => s + r.cents, 0),
      incomeCents: rows.filter((r) => r.kind === 'income' && inWeek(r)).reduce((s, r) => s + r.cents, 0),
      usualCents: Math.round(base.reduce((s, r) => s + r.cents, 0) / BASELINE_WEEKS),
      categories,
      biggest: week
        .filter((r) => r.cents > 0)
        .sort((a, b) => b.cents - a.cents)
        .slice(0, 3)
        .map((r) => ({ name: r.merchant, cents: r.cents, date: r.date })),
    },
  };
}

/** Your holdings over the last week: a total and each ticker, from week-long quotes. */
export type PortfolioWeek = { changeCents: number; changePercent: number; rows: { symbol: string; name: string; changePercent: number; changeCents: number }[] };

/** Today's and this week's moves on your holdings, for the feed and its advice. */
export type PortfolioDigest = {
  valueCents: number;
  day: { changeCents: number; changePercent: number; priced: number };
  week: PortfolioWeek | null;
  /** Biggest positions first. */
  holdings: HoldingMove[];
};

export type WatchTone = 'good' | 'warn' | 'info';
export type WatchItem = { tone: WatchTone; title: string; detail: string; href?: string };

export type UpcomingLine = { label: string; date: string; amountCents: number };

const pct = (n: number) => `${n > 0 ? '+' : ''}${n.toFixed(1)}%`;
const usd = (cents: number) => `$${Math.round(Math.abs(cents) / 100).toLocaleString('en-US')}`;

/** A holding counts as concentrated above this share of everything priced. */
export const CONCENTRATION_SHARE = 0.25;
/** A daily move this big (in percent) on something you hold is worth a look. */
export const BIG_MOVE_PERCENT = 3;
/** …and only when it changed your position by at least this much (cents). */
export const BIG_MOVE_MIN_CENTS = 10_000;
/** At most this many moves get their own line; the rest are named in one. */
const MOVES_SHOWN = 3;

/**
 * Things to look out for: spending running hot or cool next to a usual week, categories well above
 * their usual, big moves and concentration in your investments, and bills expected soon. Plain
 * rules on your own numbers, not predictions about the market.
 */
export function thingsToWatch(spending: SpendingDigest, portfolio: PortfolioDigest | null, upcoming: UpcomingLine[]): WatchItem[] {
  const items: WatchItem[] = [];
  const w = spending.week;
  if (w.usualCents > 0) {
    const ratio = w.spentCents / w.usualCents;
    if (ratio >= 1.25) {
      items.push({
        tone: 'warn',
        title: `Spending is ${Math.round((ratio - 1) * 100)}% above a usual week`,
        detail: `${usd(w.spentCents)} in the last 7 days against about ${usd(w.usualCents)} a week before that.`,
        href: '/cash-flow',
      });
    } else if (ratio <= 0.75) {
      items.push({
        tone: 'good',
        title: `Spending is ${Math.round((1 - ratio) * 100)}% below a usual week`,
        detail: `${usd(w.spentCents)} in the last 7 days against about ${usd(w.usualCents)}. A good week to move the difference to savings.`,
      });
    }
  }
  for (const c of w.categories.slice(0, 6)) {
    if (c.name === 'No category') continue; // Review handles these; a spike there is just unfiled spending.
    const now = c.variableCents;
    const was = c.usualVariableCents;
    if (now >= 10_000 && now >= 2 * Math.max(was, 1)) {
      items.push({
        tone: 'warn',
        title: `${c.name}: ${usd(now)} this week`,
        detail:
          (was > 0 ? `About ${(now / was).toFixed(1)}× your usual ${usd(was)} a week` : 'More than you usually spend on this in a week') +
          (now < c.cents ? `, not counting ${usd(c.cents - now)} of regular bills.` : '.'),
      });
    }
  }

  if (portfolio) {
    const priced = portfolio.holdings.filter((h) => h.quote);
    const total = priced.reduce((s, h) => s + h.valueCents, 0);
    // Only moves that changed your money noticeably, biggest first; the rest share one line.
    const moves = priced
      .filter((h) => Math.abs(h.quote!.changePercent) >= BIG_MOVE_PERCENT && Math.abs(h.dayChangeCents ?? 0) >= BIG_MOVE_MIN_CENTS)
      .sort((a, b) => Math.abs(b.dayChangeCents!) - Math.abs(a.dayChangeCents!));
    for (const h of moves.slice(0, MOVES_SHOWN)) {
      const move = h.quote!.changePercent;
      items.push({
        tone: move < 0 ? 'warn' : 'good',
        title: `${h.symbol} moved ${pct(move)} today`,
        detail: `${h.dayChangeCents! < 0 ? '−' : '+'}${usd(h.dayChangeCents!)} on your shares. See the headlines for ${h.symbol} below.`,
      });
    }
    const rest = moves.slice(MOVES_SHOWN);
    if (rest.length > 0) {
      items.push({
        tone: 'info',
        title: `${rest.length} more of your holdings moved ${BIG_MOVE_PERCENT}% or more today`,
        detail: rest.map((h) => `${h.symbol} ${pct(h.quote!.changePercent)}`).join(', ') + '.',
        href: '/investments',
      });
    }
    if (total > 0) {
      const top = priced.reduce((a, b) => (b.valueCents > a.valueCents ? b : a));
      const share = top.valueCents / total;
      // A broad index fund holding a big share is a plan, not a risk worth flagging.
      if (share >= CONCENTRATION_SHARE && !/total|index|s&p|500|market/i.test(top.name)) {
        items.push({
          tone: 'info',
          title: `${top.symbol} is ${Math.round(share * 100)}% of your priced investments`,
          detail: 'One position this large moves your whole portfolio. Check that is still what you want.',
          href: '/investments',
        });
      }
    }
    if (portfolio.week && Math.abs(portfolio.week.changePercent) >= 3) {
      items.push({
        tone: portfolio.week.changePercent < 0 ? 'warn' : 'good',
        title: `Investments ${portfolio.week.changePercent < 0 ? 'down' : 'up'} ${Math.abs(portfolio.week.changePercent).toFixed(1)}% this week`,
        detail: portfolio.week.changePercent < 0 ? 'Swings like this are normal; avoid selling on a bad week unless your plan changed.' : 'A good week. If one fund ran ahead, it may be time to rebalance.',
        href: '/investments',
      });
    }
  }

  const bills = upcoming.filter((u) => u.amountCents < 0);
  if (bills.length > 0) {
    const sum = bills.reduce((s, u) => s + u.amountCents, 0);
    const top = [...bills].sort((a, b) => a.amountCents - b.amountCents).slice(0, 3);
    items.push({
      tone: 'info',
      title: `${usd(sum)} in bills expected in the next 7 days`,
      detail: top.map((u) => `${u.label} ${usd(u.amountCents)} (${shortDate(u.date)})`).join(', ') + (bills.length > 3 ? `, and ${bills.length - 3} more.` : '.'),
      href: '/upcoming',
    });
  }
  return items;
}

/**
 * What to search the news for besides your tickers: the market, and the topics your biggest spending
 * categories this week touch (only the category's name leaves the app).
 */
export function newsTopics(spending: SpendingDigest): { tag: string; query: string }[] {
  const topics = [{ tag: 'Market', query: 'stock market today' }];
  const seen = new Set<string>();
  for (const c of spending.week.categories) {
    if (topics.length >= 3) break;
    const name = c.name.split(' · ').pop()!.replace(/[^\p{L}\p{N} &'-]/gu, '').trim();
    const key = name.toLowerCase();
    if (!name || seen.has(key) || /^(no category|other|misc|uncategorized|transfer)/i.test(name)) continue;
    seen.add(key);
    topics.push({ tag: name, query: /mortgage|loan|interest/i.test(name) ? 'mortgage rates' : `${name} prices` });
  }
  return topics;
}

/** The text an AI is asked to turn into a briefing. Only totals, category names, tickers and headlines. */
export function buildNewsPrompt(spending: SpendingDigest, portfolio: PortfolioDigest | null, news: NewsItem[], today: string, yearLines: string[] = []): string {
  const headings = yearLines.length ? 'four headings: "Today", "This week", "This year", and "What to watch"' : 'three headings: "Today", "This week", and "What to watch"';
  const lines = [
    `You are a calm, practical personal-finance assistant. Today is ${today}.`,
    `Write a short daily briefing for a household in plain English, under ${yearLines.length ? 320 : 250} words, with ${headings}.`,
    'Use bullet points. Mention specific numbers from below.',
    ...(yearLines.length
      ? ['Under "This year", compare with the same days last year, give one prediction for how the year ends, and one or two practical suggestions.']
      : []),
    'Connect the headlines to what this household holds or spends on when it is relevant. Do not invent facts,',
    'do not give buy or sell instructions, and say when something is uncertain.',
    '',
    '## Spending',
    `Today: $${Math.round(spending.today.spentCents / 100)} over ${spending.today.count} charges.`,
    `Yesterday: $${Math.round(spending.yesterday.spentCents / 100)}.`,
    `Last 7 days: $${Math.round(spending.week.spentCents / 100)} spent, $${Math.round(spending.week.incomeCents / 100)} income. Usual week: $${Math.round(spending.week.usualCents / 100)}.`,
    ...spending.week.categories.slice(0, 6).map((c) => `- ${c.name}: $${Math.round(c.cents / 100)} (usual $${Math.round(c.usualCents / 100)})`),
  ];
  if (portfolio) {
    lines.push('', '## Investments', `Total priced: $${Math.round(portfolio.valueCents / 100)}. Today ${pct(portfolio.day.changePercent)}.${portfolio.week ? ` This week ${pct(portfolio.week.changePercent)}.` : ''}`);
    for (const h of portfolio.holdings.slice(0, 10)) {
      lines.push(`- ${h.symbol} (${h.name}): $${Math.round(h.valueCents / 100)}${h.quote ? `, today ${pct(h.quote.changePercent)}` : ''}`);
    }
  }
  if (yearLines.length) lines.push('', ...yearLines);
  if (news.length > 0) {
    lines.push('', '## Headlines');
    for (const n of news.slice(0, 15)) lines.push(`- [${n.tag}] ${n.title}${n.source ? ` (${n.source})` : ''}`);
  }
  return lines.join('\n');
}
