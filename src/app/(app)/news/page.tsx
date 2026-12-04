import { AlertTriangle, ArrowRight, CheckCircle2, ExternalLink, Info, Laugh } from 'lucide-react';
import Link from 'next/link';
import { Suspense } from 'react';
import { NewsBriefing } from '@/components/NewsBriefing';
import { Card, Empty, Money, PageHeader } from '@/components/ui';
import { getDb } from '@/db';
import { longDate, money, shortDate, timeAgo } from '@/lib/format';
import type { NewsItem, WatchItem } from '@/lib/news';
import { geminiConfigured, getAi } from '@/server/ai';
import { requireUser } from '@/server/auth';
import { myFeatures } from '@/server/features';
import { FeatureOff } from '@/components/Features';
import { after } from 'next/server';
import { builtInJoke } from '@/lib/jokes';
import { beginAiRequest, runAiRequest } from '@/server/ai-requests';
import { dailyJoke, jokeTopic, newsBriefingState, newsFeed, savedJoke, type NewsFeedData } from '@/server/news';
import { changePercent, type YearReview } from '@/lib/year';
import type { PortfolioWeek } from '@/lib/news';

export const metadata = { title: 'News feed' };

const pct = (n: number) => `${n > 0 ? '+' : ''}${n.toFixed(2)}%`;
const tone = (n: number) => (n < 0 ? 'text-neg' : n > 0 ? 'text-pos' : 'text-muted');

export default async function NewsPage() {
  const user = await requireUser();
  if (!(await myFeatures()).has('news')) return <FeatureOff feature="news" />;
  return (
    <div className="space-y-4">
      <PageHeader title="News feed" subtitle="Your day and week in money, what to watch, and headlines on what you hold." />
      <Card title="Briefing">
        <NewsBriefing geminiReady={geminiConfigured()} initial={geminiConfigured() ? await newsBriefingState(await getDb()) : null} />
      </Card>
      <Suspense fallback={<Card><p className="py-6 text-center text-sm text-muted" role="status">Gathering today’s numbers and headlines…</p></Card>}>
        <Feed userId={user.id} />
      </Suspense>
    </div>
  );
}

async function Feed({ userId }: { userId: string }) {
  let feed: NewsFeedData;
  try {
    feed = await newsFeed(await getDb(), userId);
  } catch (error) {
    console.error('News feed failed', error);
    return <Card><Empty>The feed couldn’t load right now. Try again in a minute.</Empty></Card>;
  }
  const { spending: s, portfolio: p, watch, news, year } = feed;
  const weekDiff = s.week.spentCents - s.week.usualCents;
  return (
    <>
      <Suspense fallback={null}>
        <DailyJoke news={news} today={feed.today} />
      </Suspense>

      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        <Card title={`Today · ${longDate(feed.today)}`}>
          <dl className="grid grid-cols-2 gap-3">
            <Stat label="Spent today" cents={s.today.spentCents} note={s.today.count ? `${s.today.count} charge${s.today.count === 1 ? '' : 's'}` : 'Nothing yet'} color="rose" />
            <Stat label="Yesterday" cents={s.yesterday.spentCents} note={s.yesterday.biggest ? `Biggest: ${s.yesterday.biggest.name}` : '—'} color="slate" />
          </dl>
          {p && (
            <p className="mt-3 flex items-center justify-between rounded-xl bg-surface-2 px-3 py-2 text-sm">
              <span>Investments today</span>
              <span className={`num font-semibold ${tone(p.day.changeCents)}`}>
                {p.day.changeCents > 0 ? '+' : ''}{money(p.day.changeCents)} ({pct(p.day.changePercent)})
              </span>
            </p>
          )}
          <p className="mt-2 text-xs text-muted">Banks report new charges a few times a day, so today fills in as the day goes.</p>
        </Card>

        <Card title={`This week · ${shortDate(s.week.from)} – ${shortDate(s.week.to)}`} action={<Link href="/cash-flow" className="text-sm font-medium text-accent">Cash flow</Link>}>
          <dl className="grid grid-cols-2 gap-3">
            <Stat
              label="Spent"
              cents={s.week.spentCents}
              note={s.week.usualCents > 0 ? `${weekDiff > 0 ? money(weekDiff) + ' more' : money(-weekDiff) + ' less'} than usual` : 'No usual week yet'}
              color="rose"
            />
            <Stat label="Money in" cents={s.week.incomeCents} note={p?.week ? `Investments ${pct(p.week.changePercent)}` : ' '} color="emerald" />
          </dl>
          {s.week.categories.length > 0 && (
            <ul className="mt-3 space-y-1.5 text-sm">
              {s.week.categories.slice(0, 5).map((c) => (
                <li key={c.name} className="flex items-center justify-between gap-2">
                  <span className="truncate">{c.name}</span>
                  <span className="shrink-0 text-right">
                    <Money cents={c.cents} className="font-medium" />
                    <span className="ml-2 text-xs text-muted">usual {money(c.usualCents)}</span>
                  </span>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>

      <YearCard review={year.review} investments={year.investments} />

      <Card title={year.outlook.title}>
        <ul className="space-y-2">
          {year.outlook.items.map((w) => (
            <li key={w.title}>
              <WatchRow item={w} />
            </li>
          ))}
        </ul>
        <p className="mt-3 text-xs text-muted">Estimates from your own numbers so far, not financial advice. Real spending rarely follows a straight line.</p>
      </Card>

      <Card title="What to watch">
        {watch.length === 0 ? (
          <Empty>Nothing stands out this week. Spending and investments look like usual.</Empty>
        ) : (
          <ul className="space-y-2">
            {watch.map((w) => (
              <li key={w.title}>
                <WatchRow item={w} />
              </li>
            ))}
          </ul>
        )}
        <p className="mt-3 text-xs text-muted">Simple rules on your own numbers, not predictions or financial advice.</p>
      </Card>

      {p && p.holdings.some((h) => h.quote) && (
        <Card title="Your investments" action={<Link href="/investments" className="text-sm font-medium text-accent">Investments</Link>}>
          <ul className="divide-y divide-line text-sm">
            {p.holdings.filter((h) => h.quote).slice(0, 6).map((h) => {
              const week = p.week?.rows.find((r) => r.symbol === h.symbol);
              return (
                <li key={h.symbol} className="flex items-center justify-between gap-3 py-2">
                  <span className="min-w-0">
                    <span className="font-semibold">{h.symbol}</span>
                    <span className="block truncate text-xs text-muted">{h.name}</span>
                  </span>
                  <span className="num shrink-0 text-right">
                    <span className={`block ${tone(h.quote!.changePercent)}`}>{pct(h.quote!.changePercent)} today</span>
                    {week && <span className={`block text-xs ${tone(week.changePercent)}`}>{pct(week.changePercent)} week</span>}
                  </span>
                </li>
              );
            })}
          </ul>
        </Card>
      )}

      <Card title="Headlines for you">
        {news.length === 0 ? <Empty>No headlines could be loaded right now.</Empty> : <Headlines items={news} />}
        <p className="mt-3 text-xs text-muted">From Yahoo Finance (your tickers) and Google News (the market and what you spend on). Links open the publisher’s site.</p>
      </Card>
    </>
  );
}

/**
 * The saved joke of the day, or a built-in one for now while Gemini writes today's in the background
 * (bug #21: Gemini can take minutes, and the page shouldn't wait for a joke).
 */
async function todaysJoke(news: NewsFeedData['news'], today: string) {
  const db = await getDb();
  const saved = await savedJoke(db, today);
  if (saved) return saved;
  if (!geminiConfigured()) return dailyJoke(db, null, news, today);
  const ai = getAi();
  const request = await beginAiRequest(db, jokeTopic(today), null);
  if (request.started) after(() => runAiRequest(db, request.id, () => dailyJoke(db, ai, news, today), null));
  return { text: builtInJoke(today), fromNews: false };
}

async function DailyJoke({ news, today }: { news: NewsFeedData['news']; today: string }) {
  const joke = await todaysJoke(news, today).catch(() => null);
  if (!joke) return null;
  return (
    <div className="flex items-start gap-3 rounded-2xl bg-gradient-to-br from-amber-400/15 to-pink-400/10 p-4">
      <Laugh className="mt-0.5 size-6 shrink-0 text-amber-600 dark:text-amber-300" aria-hidden />
      <div className="min-w-0">
        <p className="text-xs font-semibold uppercase tracking-wide text-muted">Joke of the day</p>
        <p className="mt-1 text-sm leading-relaxed">{joke.text}</p>
        {joke.fromNews && <p className="mt-1 text-xs text-muted">Inspired by today’s headlines, written by Gemini.</p>}
      </div>
    </div>
  );
}

function Change({ now, was, lowerIsGood }: { now: number; was: number; lowerIsGood?: boolean }) {
  const change = changePercent(now, was);
  if (change === null) return <span className="text-muted">no data last year</span>;
  const good = lowerIsGood ? change <= 0 : change >= 0;
  return (
    <span className={good ? 'text-pos' : 'text-neg'}>
      {change > 0 ? '+' : ''}
      {Math.round(change)}% vs {money(was)}
    </span>
  );
}

function YearCard({ review: r, investments }: { review: YearReview; investments: PortfolioWeek | null }) {
  const t = r.thisYear;
  const l = r.lastYear;
  const rate = (v: number | null) => (v === null ? '—' : `${Math.round(v * 100)}%`);
  const shown = r.categories.filter((c) => c.cents > 0).slice(0, 8);
  return (
    <Card title={`This year · ${shortDate(r.from)} – ${shortDate(r.to)}`} action={<Link href="/reports" className="text-sm font-medium text-accent">Reports</Link>}>
      <dl className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <YearStat label="Spent" cents={t.spending} note={r.hasLastYear ? <Change now={t.spending} was={l.spending} lowerIsGood /> : `${r.daysElapsed} days so far`} color="rose" />
        <YearStat label="Money in" cents={t.income} note={r.hasLastYear ? <Change now={t.income} was={l.income} /> : ' '} color="emerald" />
        <YearStat label="Kept" cents={t.net} note={`${rate(t.savingsRate)} of money in${r.hasLastYear ? ` · last year ${rate(l.savingsRate)}` : ''}`} color="sky" />
        <div className="rounded-xl bg-gradient-to-br from-violet-500/15 to-violet-500/5 p-3">
          <dt className="text-xs font-medium text-muted">Investments</dt>
          <dd className={`num text-lg font-semibold ${investments ? tone(investments.changeCents) : ''}`}>
            {investments ? `${investments.changeCents > 0 ? '+' : ''}${money(investments.changeCents)}` : '—'}
          </dd>
          <dd className="truncate text-xs text-muted">{investments ? `${pct(investments.changePercent)} since Jan 1` : 'No prices yet'}</dd>
        </div>
      </dl>
      <p className="mt-2 text-xs text-muted">
        {r.hasLastYear ? `Compared with ${shortDate(r.lastFrom)} – ${shortDate(r.lastTo)}, ${r.year - 1}. ` : `Tally has no data for most of ${r.year - 1}, so there is nothing to compare with yet. `}
        Investments: today’s shares since January 1 (or their first trading day, if they started trading this year).
      </p>
      {shown.length > 0 && (
        <details className="mt-3">
          <summary className="cursor-pointer py-2 text-sm font-medium text-accent">Where it went{r.hasLastYear ? ', next to last year' : ''}</summary>
          <ul className="space-y-1.5 text-sm">
            {shown.map((c) => (
              <li key={c.name} className="flex items-center justify-between gap-2">
                <span className="truncate">{c.name}</span>
                <span className="shrink-0 text-right">
                  <Money cents={c.cents} className="font-medium" />
                  {r.hasLastYear && (
                    <span className={`ml-2 text-xs ${c.changeCents > 0 ? 'text-neg' : 'text-pos'}`}>
                      {c.changeCents > 0 ? '+' : c.changeCents < 0 ? '−' : ''}
                      {money(Math.abs(c.changeCents))}
                    </span>
                  )}
                </span>
              </li>
            ))}
          </ul>
        </details>
      )}
    </Card>
  );
}

function YearStat({ label, cents, note, color }: { label: string; cents: number; note: React.ReactNode; color: 'rose' | 'emerald' | 'sky' }) {
  const bg = { rose: 'from-rose-500/15 to-rose-500/5', emerald: 'from-emerald-500/15 to-emerald-500/5', sky: 'from-sky-500/15 to-sky-500/5' }[color];
  return (
    <div className={`rounded-xl bg-gradient-to-br p-3 ${bg}`}>
      <dt className="text-xs font-medium text-muted">{label}</dt>
      <dd className="num text-lg font-semibold">{money(cents)}</dd>
      <dd className="truncate text-xs">{note}</dd>
    </div>
  );
}

function Stat({ label, cents, note, color }: { label: string; cents: number; note: string; color: 'rose' | 'emerald' | 'slate' }) {
  const bg = { rose: 'from-rose-500/15 to-rose-500/5', emerald: 'from-emerald-500/15 to-emerald-500/5', slate: 'from-slate-500/15 to-slate-500/5' }[color];
  return (
    <div className={`rounded-xl bg-gradient-to-br p-3 ${bg}`}>
      <dt className="text-xs font-medium text-muted">{label}</dt>
      <dd className="num text-lg font-semibold">{money(cents)}</dd>
      <dd className="truncate text-xs text-muted">{note}</dd>
    </div>
  );
}

function WatchRow({ item }: { item: WatchItem }) {
  const Icon = item.tone === 'warn' ? AlertTriangle : item.tone === 'good' ? CheckCircle2 : Info;
  const colors = { warn: 'bg-warn-soft text-warn', good: 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300', info: 'bg-sky-500/10 text-sky-700 dark:text-sky-300' }[item.tone];
  const body = (
    <>
      <Icon className="mt-0.5 size-5 shrink-0" aria-hidden />
      <span className="min-w-0 flex-1">
        <span className="block font-semibold">{item.title}</span>
        <span className="block text-sm text-ink/80">{item.detail}</span>
      </span>
      {item.href && <ArrowRight className="mt-0.5 size-4 shrink-0" aria-hidden />}
    </>
  );
  const cls = `flex min-h-11 items-start gap-3 rounded-xl p-3 ${colors}`;
  return item.href ? <Link href={item.href} className={`${cls} transition hover:opacity-90`}>{body}</Link> : <div className={cls}>{body}</div>;
}

const SHOWN = 8;

function Headlines({ items }: { items: NewsItem[] }) {
  const row = (n: NewsItem) => (
    <li key={n.link}>
      <a href={n.link} target="_blank" rel="noopener noreferrer" className="-mx-2 flex min-h-11 items-start gap-3 rounded-lg px-2 py-2 hover:bg-surface-2">
        <span className="mt-0.5 shrink-0 rounded-full bg-accent-soft px-2 py-0.5 text-xs font-semibold text-accent">{n.tag}</span>
        <span className="min-w-0 flex-1">
          <span className="block text-sm font-medium leading-snug">{n.title}</span>
          <span className="block text-xs text-muted">{[n.source, n.publishedAt ? timeAgo(n.publishedAt) : null].filter(Boolean).join(' · ')}</span>
        </span>
        <ExternalLink className="mt-1 size-3.5 shrink-0 text-muted" aria-hidden />
      </a>
    </li>
  );
  return (
    <>
      <ul className="space-y-1">{items.slice(0, SHOWN).map(row)}</ul>
      {items.length > SHOWN && (
        <details className="mt-2">
          <summary className="cursor-pointer py-2 text-sm font-medium text-accent">{items.length - SHOWN} more headlines</summary>
          <ul className="space-y-1">{items.slice(SHOWN).map(row)}</ul>
        </details>
      )}
    </>
  );
}
