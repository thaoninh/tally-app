import type { Db } from '@/db';
import { categoryLabel } from '@/lib/categories';
import { cashFlowInsights } from '@/lib/cashflow-insights';
import { money, monthLabel, shortDate, signedMoney, timeAgo } from '@/lib/format';
import { incomeDates, FREQUENCY_LABELS } from '@/lib/income';
import { investmentTotals } from '@/lib/investment-totals';
import { pickerLabels } from '@/lib/account-names';
import { balanceSheetOf, netWorthStatement, type SheetKind } from '@/lib/net-worth';
import { changeLine, changeSince } from '@/lib/net-worth-change';
import { holdingsReturn, rangeStart, seriesReturn } from '@/lib/performance';
import { addDays, monthPeriod, shiftMonth, yearPeriod, type Period } from '@/lib/periods';
import { summarize } from '@/lib/summary';
import type { Panel } from '@/lib/agent/panels';
import { thin } from '@/lib/agent/panels';
import { categoryNamed, keywordVsCategory } from '@/lib/agent/keyword-category';
import type { ToolCall } from '@/lib/agent/intent';
import { FEATURES, type FeatureKey } from '@/lib/features';
import { askTally, type Card, type Reader } from '../assistant';
import { AiFailure } from '../ai';
import { CHANGE_NOT_READ } from '@/lib/assistant/retry';
import { flows, listAccounts, listCategories, listConnections, listTransactions, netWorthByMonth, netWorthChange } from '../data';
import { forecastStart } from '../forecast';
import { listIncomeSources } from '../income';
import { listMortgages } from '../loans';
import { spendingForFeed } from '../news';
import { upcomingPredictions } from '../predictions';
import { upcomingTotals } from '@/lib/upcoming';
import { BENCHMARKS, priceSeries, priceSymbol } from '../prices';
import { investmentWatch, listLiveHoldings, type QuoteSource } from '../quotes';

/**
 * The Tally agent's tools (bug #35). Each one only reads, using the same functions as the page it
 * stands for, so the agent can never say a number the page doesn't. `make_change` is the exception:
 * it hands the sentence to Ask Tally, which offers cards and changes nothing until one is confirmed.
 *
 * A tool gives back `facts` for Gemini (amounts already written as dollars, no account numbers),
 * a `panel` for the screen, and a one-line `brief` used when Gemini isn't there.
 */

export type AgentCtx = { db: Db; userId: string; today: string; quotes: QuoteSource; reader: Reader; features: ReadonlySet<string> };

/**
 * `say`: a sentence Tally writes itself and puts in the answer as is, whoever writes the rest, so a
 * number like net worth reads the same on every path (QA 2026-12-18).
 */
export type ToolResult = { facts: unknown; panel?: Panel; cards?: Card[]; brief: string; say?: string };

type Schema = { type: 'OBJECT'; properties: Record<string, { type: string; description: string }>; required?: string[] };

export type AgentTool = {
  name: ToolCall['tool'];
  description: string;
  parameters?: Schema;
  /** A part of Tally this person can turn off (Settings → Features): the tool isn't offered while it is. */
  feature?: FeatureKey;
  /** What the chat shows while it runs. */
  step(args: Record<string, unknown>): string;
  run(ctx: AgentCtx, args: Record<string, unknown>): Promise<ToolResult>;
};

/**
 * Amounts for Gemini carry no sign it could double (QA 2026-12-18: "subtracting -$17,467.03 in
 * liabilities"): what's owed is a positive amount under a name that says so; a change or gain has
 * its sign written like a percentage (+$120.00, -$40.00); a transaction says in or out.
 */
const signed = (cents: number) => `${cents > 0 ? '+' : ''}${money(cents)}`;
const inOut = (cents: number) => `${money(Math.abs(cents))} ${cents < 0 ? 'out' : 'in'}`;
const kinds = (list: SheetKind[]) => list.map((k) => ({ kind: k.label, covers: k.basis, amount: money(k.cents) }));

const pct = (fraction: number | null, digits = 1) => (fraction === null ? null : `${fraction >= 0 ? '+' : ''}${(fraction * 100).toFixed(digits)}%`);
const share = (part: number, whole: number) => (whole > 0 ? Math.round((part / whole) * 100) : null);
const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : undefined);
const isMonth = (v: string | undefined): v is string => Boolean(v && /^\d{4}-(0[1-9]|1[0-2])$/.test(v));
const isYear = (v: string | undefined): v is string => Boolean(v && /^\d{4}$/.test(v));

/**
 * The period a cash flow or income question is about: a month ("YYYY-MM"), a whole year ("YYYY",
 * QA 2026-12-17), or this month. Never the future; `soFar` when it's still running.
 */
function askedPeriod(asked: string | undefined, today: string): { period: Period; soFar: boolean; href: string; isYear: boolean } {
  const thisMonth = today.slice(0, 7);
  const thisYear = today.slice(0, 4);
  if (isYear(asked) && asked <= thisYear) {
    return { period: yearPeriod(Number(asked)), soFar: asked === thisYear, href: `/cash-flow?y=${asked}`, isYear: true };
  }
  const month = isMonth(asked) && asked <= thisMonth ? asked : thisMonth;
  return { period: monthPeriod(month), soFar: month === thisMonth, href: `/cash-flow?m=${month}`, isYear: false };
}
const isDay = (v: string | undefined): v is string => Boolean(v && /^\d{4}-\d{2}-\d{2}$/.test(v));

/** "Dec 1–17", or "Nov 28–Dec 4" across months. */
export function dayRange(from: string, to: string): string {
  if (from === to) return shortDate(from);
  return from.slice(0, 7) === to.slice(0, 7) ? `${shortDate(from)}–${Number(to.slice(8))}` : `${shortDate(from)}–${shortDate(to)}`;
}

/** Asks each symbol once, however many tools want it in one answer. */
export function onceEach(source: QuoteSource): QuoteSource {
  const seen = new Map<string, ReturnType<QuoteSource>>();
  return (symbol) => {
    if (!seen.has(symbol)) seen.set(symbol, source(symbol));
    return seen.get(symbol)!;
  };
}

async function categoryNamer(db: Db) {
  const list = await listCategories(db);
  const byId = new Map(list.map((c) => [c.id, c]));
  return (id: number | null) => {
    const c = id === null ? undefined : byId.get(id);
    return c ? categoryLabel(c, byId) : 'No category';
  };
}

const investments: AgentTool = {
  name: 'investments',
  description:
    'Investments: total value, gain over cost, how today’s holdings did over the past year next to the S&P 500, today’s move, and the biggest positions with today’s change. Use for questions about investments, portfolio, stocks, retirement accounts or the market.',
  step: () => 'Reading your holdings and prices',
  async run({ db, userId, today, quotes }) {
    const [live, accounts, watch] = await Promise.all([listLiveHoldings(db, quotes), listAccounts(db), investmentWatch(db, userId, quotes)]);
    const invest = accounts.filter((a) => !a.hidden && (a.type === 'investment' || a.type === 'retirement'));
    if (!invest.length) return { facts: { investmentAccounts: 0 }, brief: 'No investment accounts are connected yet. Connect one on Investments.' };
    const totals = investmentTotals(invest, live);
    const bench = BENCHMARKS[0];
    const symbolOf = (h: (typeof live)[number]) => priceSymbol(h.ticker, h.type, h.isCash);
    const prices = await priceSeries(db, [bench.symbol, ...live.flatMap((h) => symbolOf(h) ?? [])], rangeStart('1Y', today));
    const calendar = (prices.get(bench.symbol) ?? []).map((c) => c.date);
    const benchLine = seriesReturn(prices.get(bench.symbol), calendar);
    const mine = holdingsReturn(live.map((h) => ({ symbol: symbolOf(h), valueCents: h.valueCents, isCash: h.isCash })), prices, calendar);
    const yearReturn = mine.points?.at(-1) ?? null;
    const benchReturn = benchLine?.at(-1) ?? null;
    // Biggest first, whatever order Home's Investment watch is set to.
    const top = [...watch.holdings.rows].sort((a, b) => b.valueCents - a.valueCents).slice(0, 6).map((r) => ({
      symbol: r.symbol,
      name: r.name,
      valueCents: r.valueCents,
      changePercent: r.quote ? r.quote.changePercent : null,
    }));
    const gainPercent = totals.hasCost && totals.costCents > 0 ? totals.gainCents / totals.costCents : null;
    const day = watch.holdings.total;
    const panel: Panel = {
      type: 'investments',
      href: '/investments',
      valueCents: totals.valueCents,
      gainCents: totals.hasCost ? totals.gainCents : null,
      gainPercent,
      yearReturn,
      benchReturn,
      benchLabel: bench.label,
      line: mine.points ? thin(mine.points) : null,
      benchLine: benchLine ? thin(benchLine) : null,
      dayChangeCents: day.dayChangeCents,
      dayChangePercent: day.changePercent,
      top,
    };
    const movers = [...watch.holdings.rows]
      .filter((r) => r.quote)
      .sort((a, b) => Math.abs(b.quote!.changePercent) - Math.abs(a.quote!.changePercent))
      .slice(0, 3);
    return {
      panel,
      facts: {
        value: money(totals.valueCents),
        gainOverCost: totals.hasCost ? signed(totals.gainCents) : 'unknown (no cost basis)',
        gainOverCostPercent: pct(gainPercent),
        pastYearReturnOfTodaysHoldings: pct(yearReturn),
        sp500PastYear: pct(benchReturn),
        shareOfValueInThatReturn: mine.totalCents > 0 ? `${share(mine.coveredCents, mine.totalCents)}%` : null,
        today: { change: signed(day.dayChangeCents), percent: `${day.changePercent.toFixed(2)}%`, marketOpen: watch.marketOpen },
        biggestPositions: top.map((t) => ({ symbol: t.symbol, name: t.name, value: money(t.valueCents), share: `${share(t.valueCents, totals.valueCents)}%`, today: t.changePercent === null ? null : `${t.changePercent.toFixed(2)}%` })),
        biggestMovesToday: movers.map((m) => ({ symbol: m.symbol, today: `${m.quote!.changePercent.toFixed(2)}%`, change: m.dayChangeCents === null ? null : signed(m.dayChangeCents) })),
        accounts: invest.map((a) => ({ name: a.name, institution: a.institutionName, value: money(a.balanceCents) })),
      },
      brief:
        `Your investments are worth ${money(totals.valueCents)}` +
        (totals.hasCost ? `, ${totals.gainCents >= 0 ? 'up' : 'down'} ${money(Math.abs(totals.gainCents))} over what you paid` : '') +
        (yearReturn !== null && benchReturn !== null ? `. Over the past year today’s holdings moved ${pct(yearReturn)}, against ${pct(benchReturn)} for the ${bench.label}.` : '.'),
    };
  },
};

const cashFlow: AgentTool = {
  name: 'cash_flow',
  description:
    'Cash flow for one month (default: this month so far): income, spending, what was left over, spending by category, business investment (rental properties) income and costs, card benefits, and the usual month’s spending for comparison. Use for spending, budget, saving and category questions.',
  parameters: {
    type: 'OBJECT',
    properties: { month: { type: 'STRING', description: 'The month as YYYY-MM, or a whole year as YYYY (for "this year", "last year"). Leave out for this month.' } },
  },
  step: (args) => `Reading ${isMonth(str(args.month)) ? monthPeriod(str(args.month)!).label : isYear(str(args.month)) ? str(args.month) : 'this month'}’s cash flow`,
  async run({ db, today }, args) {
    const { period, soFar, href, isYear: wholeYear } = askedPeriod(str(args.month), today);
    const month = period.from.slice(0, 7);
    const [rows, before, nameOf] = await Promise.all([
      flows(db, period.from, period.to),
      // "A usual month" only makes sense next to a month.
      wholeYear ? Promise.resolve([] as Awaited<ReturnType<typeof flows>>) : flows(db, monthPeriod(shiftMonth(month, -3)).from, monthPeriod(shiftMonth(month, -1)).to),
      categoryNamer(db),
    ]);
    const s = summarize(rows);
    const ins = cashFlowInsights(rows);
    const monthsBefore = new Set(before.filter((r) => r.kind === 'expense').map((r) => r.month)).size;
    const usual = monthsBefore ? Math.round(summarize(before).spending / monthsBefore) : null;
    const categories = ins.categories.slice(0, 10).map((c) => ({ name: nameOf(c.categoryId), cents: c.cents, share: c.ofSpending }));
    return {
      panel: {
        type: 'cashflow',
        href,
        label: soFar ? `${period.label} so far` : period.label,
        incomeCents: s.income,
        spendingCents: s.spending,
        leftOverCents: s.net,
        usualSpendingCents: usual,
        categories: categories.slice(0, 6),
      },
      facts: {
        period: soFar ? `${period.label}, through ${shortDate(today)} (${wholeYear ? 'year' : 'month'} not over)` : period.label,
        days: dayRange(period.from, soFar ? today : period.to),
        source: 'Cash flow page',
        income: money(s.income),
        spending: money(s.spending),
        leftOver: signed(s.net),
        savingsRate: pct(ins.leftOverOfIncome, 0),
        usualMonthSpending: usual === null ? null : money(usual),
        jobIncome: money(s.job),
        businessInvestment: { income: money(s.rentalIncome), costs: money(s.rentalCosts), net: signed(s.rentalNet) },
        cardBenefits: money(s.benefits),
        businessCosts: money(s.business),
        personalSpending: money(s.personal),
        fixedCosts: money(s.fixed),
        recurring: money(s.recurring),
        topCategories: categories.map((c) => ({ name: c.name, amount: money(c.cents), shareOfSpending: c.share === null ? null : `${Math.round(c.share * 100)}%` })),
      },
      // Says the period and where the numbers come from (QA 2026-12-17).
      brief:
        `${period.label}${soFar ? ' so far' : ''} (${dayRange(period.from, soFar ? today : period.to)}): spent ${money(s.spending)}` +
        ` and brought in ${money(s.income)}, from Cash flow` +
        (usual !== null ? `. A usual month’s spending is about ${money(usual)}` : '') +
        (categories[0] ? `. The biggest category was ${categories[0].name} at ${money(categories[0].cents)}.` : '.'),
    };
  },
};

const thisWeek: AgentTool = {
  name: 'this_week',
  description: 'The last 7 days: spending next to a usual week, by category, the biggest charges, and today and yesterday. Use for "this week", "today", "lately".',
  step: () => 'Comparing this week with a usual week',
  async run({ db, today }) {
    const d = await spendingForFeed(db, today);
    const w = d.week;
    return {
      panel: {
        type: 'week',
        href: `/transactions?from=${w.from}&to=${w.to}`,
        from: w.from,
        to: w.to,
        spentCents: w.spentCents,
        usualCents: w.usualCents,
        incomeCents: w.incomeCents,
        categories: w.categories.slice(0, 5).map((c) => ({ name: c.name, cents: c.cents, usualCents: c.usualCents })),
        biggest: w.biggest.slice(0, 3),
      },
      facts: {
        week: `${shortDate(w.from)} to ${shortDate(w.to)}`,
        spent: money(w.spentCents),
        usualWeek: money(w.usualCents),
        income: money(w.incomeCents),
        categories: w.categories.slice(0, 8).map((c) => ({ name: c.name, spent: money(c.cents), usual: money(c.usualCents) })),
        biggestCharges: w.biggest.map((b) => ({ name: b.name, amount: money(b.cents), date: b.date })),
        today: { spent: money(d.today.spentCents), charges: d.today.count },
        yesterday: { spent: money(d.yesterday.spentCents), charges: d.yesterday.count },
      },
      brief: `In the last 7 days you spent ${money(w.spentCents)}; a usual week is about ${money(w.usualCents)}.`,
    };
  },
};

const upcoming: AgentTool = {
  name: 'upcoming',
  description: 'Bills, subscriptions, mortgage payments and paychecks expected in the coming days (from past patterns). Use for bills, due dates, what’s coming up.',
  parameters: { type: 'OBJECT', properties: { days: { type: 'INTEGER', description: 'How many days ahead, 1 to 60. Default 14.' } } },
  step: () => 'Looking at what’s coming up',
  async run({ db, today }, args) {
    const days = Math.min(60, Math.max(1, Math.round(Number(args.days) || 14)));
    const list = (await upcomingPredictions(db, days, today)).sort((a, b) => a.date.localeCompare(b.date));
    const { outCents, inCents } = upcomingTotals(list);
    const rows = list.map((p) => ({ date: p.date, label: p.label, amountCents: p.amountCents, approximate: p.approximate }));
    return {
      panel: { type: 'upcoming', href: `/upcoming?days=${days}`, days, rows: rows.slice(0, 12), outCents, inCents },
      facts: {
        days,
        goingOut: money(outCents),
        comingIn: money(inCents),
        items: rows.slice(0, 30).map((r) => ({ date: r.date, name: r.label, amount: inOut(r.amountCents), approximate: r.approximate })),
      },
      brief: list.length
        ? `In the next ${days} days ${list.filter((p) => p.amountCents < 0).length} bills come to ${money(outCents)}, and ${money(inCents)} is expected in.`
        : `Nothing is expected in the next ${days} days.`,
    };
  },
};

const netWorth: AgentTool = {
  name: 'net_worth',
  description: 'Net worth: assets minus liabilities from every visible account, by kind, the last 12 months’ trend, and which accounts moved it in the last 30 days. Use for net worth, why it rose or dropped, assets, debts, liabilities.',
  step: () => 'Adding up your accounts',
  async run({ db, today }) {
    const [accounts, history] = await Promise.all([listAccounts(db), netWorthByMonth(db, 12)]);
    // One breakdown for every answer (QA 2026-12-18), gross: homes at value, mortgages owed.
    const sheet = balanceSheetOf(accounts);
    const statement = netWorthStatement(sheet, today);
    // Which accounts moved it (bug #40): the same lines as Accounts → What changed.
    const change = await netWorthChange(db, accounts, changeSince(today), today);
    const labels = pickerLabels(accounts);
    const movers = (change?.accounts ?? []).slice(0, 5).map((c) => ({
      account: labels.get(c.accountId)!,
      change: signedMoney(c.changeCents),
      biggestMove: `${signedMoney(c.biggest.cents)} on ${shortDate(c.biggest.date)}`,
      ...(c.addedOn && { note: `New to Tally on ${shortDate(c.addedOn)}` }),
    }));
    const moved = change && movers.length ? `${changeLine(change)}. Biggest: ${movers.slice(0, 3).map((m) => `${m.account} ${m.change}`).join(', ')}.` : '';
    const yearAgo = history[0]?.cents;
    const trend = yearAgo !== undefined && history.length > 1 ? `Net worth is ${sheet.netWorthCents >= yearAgo ? 'up' : 'down'} from ${money(yearAgo)} in ${monthLabel(history[0]!.month)}.` : '';
    return {
      panel: { type: 'networth', href: '/accounts', netWorthCents: sheet.netWorthCents, assetsCents: sheet.assetsCents, debtsCents: -sheet.liabilitiesCents, line: history },
      say: statement,
      facts: {
        // Gemini gets the figures, never the sentence itself, so it can't write it back (QA 2026-12-18 F2).
        note: 'Tally already put its net worth sentence (assets − liabilities = net worth) in the answer. Do not say these totals again, and never work out other totals: a mortgage is never taken off a home’s value.',
        netWorth: money(sheet.netWorthCents),
        assets: money(sheet.assetsCents),
        liabilitiesOwed: money(sheet.liabilitiesCents),
        assetsByKind: kinds(sheet.assets),
        liabilitiesOwedByKind: kinds(sheet.liabilities),
        trend: history.map((p) => ({ month: p.month, netWorth: money(p.cents) })),
        ...(change && { recentChange: { since: change.from, total: signedMoney(change.changeCents), biggestAccounts: movers } }),
      },
      brief: [statement, trend, moved].filter(Boolean).join(' '),
    };
  },
};

const income: AgentTool = {
  name: 'income',
  description:
    'Expected income (paychecks and other sources entered on the Income tab, with the next date) and income counted in a month or year (default: this month so far). Use for paychecks, salary, deposits.',
  parameters: { type: 'OBJECT', properties: { month: { type: 'STRING', description: 'The month as YYYY-MM, or a whole year as YYYY. Leave out for this month.' } } },
  step: () => 'Checking your income',
  async run({ db, today }, args) {
    const { period: month, soFar } = askedPeriod(str(args.month), today);
    const [sources, rows] = await Promise.all([listIncomeSources(db), flows(db, month.from, month.to)]);
    const list = sources
      .filter((s) => s.enabled)
      .map((s) => ({ name: s.name, amountCents: s.amountCents, frequency: FREQUENCY_LABELS[s.frequency], next: incomeDates(s, today, addDays(today, 400))[0] ?? null }));
    const s = summarize(rows);
    return {
      panel: { type: 'income', href: '/income', sources: list, monthCents: s.income, monthLabel: month.label },
      facts: {
        expectedSources: list.map((x) => ({ name: x.name, amount: money(x.amountCents), how: x.frequency, next: x.next })),
        counted: {
          period: soFar ? `${month.label}, through ${shortDate(today)}` : month.label,
          days: dayRange(month.from, soFar ? today : month.to),
          source: 'Cash flow page',
          total: money(s.income),
          job: money(s.job),
          businessInvestment: money(s.rentalIncome),
          cardBenefits: money(s.benefits),
        },
      },
      brief: `${soFar ? 'So far in' : 'In'} ${month.label} (${dayRange(month.from, soFar ? today : month.to)}) ${money(s.income)} came in, ${money(s.job)} of it from jobs, from Cash flow.`,
    };
  },
};

const mortgages: AgentTool = {
  name: 'mortgages',
  description: 'Mortgages: balance, rate, monthly payment, next payment and payoff date, and home value/equity where known.',
  step: () => 'Reading your mortgages',
  async run({ db, today }) {
    const list = (await listMortgages(db, today)).filter((m) => !m.hidden);
    const rows = list.map((m) => ({
      name: m.name,
      balanceCents: m.balanceCents,
      ratePercent: m.ratePercent,
      paymentCents: m.paymentCents + m.escrowCents,
      nextPayment: m.nextPayment,
      payoff: m.payoff ? m.payoff.date : null,
    }));
    return {
      panel: { type: 'mortgages', href: '/mortgages', rows },
      facts: list.map((m) => ({
        name: m.name,
        property: m.propertyName,
        balance: money(m.balanceCents),
        ratePercent: m.ratePercent,
        monthlyPayment: money(m.paymentCents + m.escrowCents),
        nextPayment: m.nextPayment,
        payoffDate: m.payoff?.date ?? null,
        interestThisYear: money(m.interestThisYearCents),
        homeValue: m.home ? money(m.home.valueCents) : null,
        equity: m.home ? money(m.home.equityCents) : null,
      })),
      brief: rows.length
        ? `You have ${rows.length} mortgage${rows.length === 1 ? '' : 's'} with ${money(rows.reduce((s, r) => s + r.balanceCents, 0))} left to pay.`
        : 'No mortgages are set up. Add one on Mortgages.',
    };
  },
};

const connections: AgentTool = {
  name: 'connections',
  description: 'Bank and brokerage connections: which are working, which need you to sign in again, and when each last updated.',
  step: () => 'Checking your bank connections',
  async run({ db }) {
    const list = await listConnections(db);
    const rows = list.map((c) => ({ name: c.institutionName ?? 'Bank', ok: c.status === 'ok', status: c.status, updated: c.lastSyncedAt ? timeAgo(c.lastSyncedAt) : null }));
    const broken = rows.filter((r) => !r.ok);
    return {
      panel: { type: 'connections', href: '/accounts', rows },
      facts: rows,
      brief: broken.length ? `${broken.map((b) => b.name).join(', ')} need${broken.length === 1 ? 's' : ''} attention on Accounts.` : `All ${rows.length} connections are working.`,
    };
  },
};

const forecast: AgentTool = {
  name: 'forecast',
  feature: 'forecast',
  description: 'The starting point of the Forecast: average monthly income and spending lately, what that saves, and today’s cash, investments, real estate and debts. Use for "am I on track", saving and the future.',
  step: () => 'Reading your forecast',
  async run({ db, today }) {
    const [f, accounts] = await Promise.all([forecastStart(db, today), listAccounts(db)]);
    const incomeCents = f.jobIncomeCents + f.otherIncomeCents;
    const savedCents = incomeCents - f.spendingCents;
    const mortgageCents = f.mortgages.reduce((s, m) => s + m.balanceCents, 0);
    // "Net worth today" is Home's number, from the one breakdown (QA 2026-12-18).
    const sheet = balanceSheetOf(accounts);
    const netWorthCents = sheet.netWorthCents;
    return {
      panel: { type: 'forecast', href: '/forecast', incomeCents, spendingCents: f.spendingCents, savedCents, months: f.averagedMonths, netWorthCents },
      // Net worth is said the one way every answer says it (QA 2026-12-18), by Tally, whichever of
      // this and net_worth runs: Gemini only gets the figures (QA 2026-12-18 F2: it wrote the sentence
      // it was handed back with bold figures, so the Assets paragraph showed twice).
      say: netWorthStatement(sheet, today),
      facts: {
        averagedOverMonths: f.averagedMonths,
        monthlyIncome: money(incomeCents),
        monthlySpending: money(f.spendingCents),
        monthlySaved: money(savedCents),
        note: 'Tally already put its net worth sentence (assets − liabilities = net worth) in the answer. Do not say those totals again. The starting point below is what the Forecast grows; it is not another way to add up assets.',
        netWorthToday: money(netWorthCents),
        startingPoint: {
          cash: money(f.cashCents),
          investments: money(f.investCents),
          realEstate: money(f.realEstateCents),
          mortgagesOwed: money(mortgageCents),
          otherDebtsOwed: money(f.otherDebtCents),
        },
      },
      brief: `Lately you bring in about ${money(incomeCents)} a month and spend ${money(f.spendingCents)}, so about ${money(savedCents)} a month is left to save.`,
    };
  },
};

/** How many matches a search adds up; past it the total says "or more". */
const MATCH_LIMIT = 2000;

const findTransactions: AgentTool = {
  name: 'find_transactions',
  description: 'Finds transactions by words in the name or merchant (e.g. "costco") and/or a date range. Returns up to 8 rows and the count.',
  parameters: {
    type: 'OBJECT',
    properties: {
      query: { type: 'STRING', description: 'Words to look for in the name or merchant.' },
      from: { type: 'STRING', description: 'First date, YYYY-MM-DD.' },
      to: { type: 'STRING', description: 'Last date, YYYY-MM-DD.' },
    },
  },
  step: (args) => (str(args.query) ? `Looking for “${str(args.query)}”` : 'Looking through transactions'),
  async run({ db, today }, args) {
    const q = str(args.query)?.slice(0, 80);
    const from = isDay(str(args.from)) ? str(args.from) : undefined;
    const to = isDay(str(args.to)) ? str(args.to) : undefined;
    // Every match counts toward the total (up to MATCH_LIMIT), not only the first 100.
    const [list, nameOf, categoryList] = await Promise.all([listTransactions(db, { q, from, to, limit: MATCH_LIMIT }), categoryNamer(db), listCategories(db)]);
    const rows = list.slice(0, 8).map((t) => ({ id: t.id, date: t.date, name: t.merchant ?? t.name, amountCents: t.amountCents, category: t.categoryId === null ? null : nameOf(t.categoryId), account: t.accountName }));
    const count = list.length;
    const totalCents = list.reduce((s, t) => s + t.amountCents, 0);
    const params = new URLSearchParams({ ...(q && { q }), ...(from && { from }), ...(to && { to }) });
    const title = q ? `“${q}”` : 'Transactions';
    // Words that name a category ("coffee" → Coffee): the search and the category are different sets,
    // so both totals are said with the difference and the merchants that make it (polish 2026-12-18 A4).
    const category = q ? categoryNamed(q, categoryList) : undefined;
    let reconcile: ReturnType<typeof keywordVsCategory> | null = null;
    if (q && category && count < MATCH_LIMIT) {
      const kind = category.kind as 'income' | 'expense';
      // The category's rows exactly as Cash flow counts them (the drill-down's list).
      // A receipt split counts by its parts, so the parts are picked out here rather than by the transaction's own category.
      const counted = (await listTransactions(db, { flow: { kind }, from, to, today, limit: 100_000 })).filter((t) => t.categoryId === category.id);
      const asRow = (t: (typeof list)[number]) => ({ id: t.id, name: t.merchant ?? t.name, amountCents: t.amountCents, category: nameOf(t.categoryId) });
      reconcile = keywordVsCategory(q, nameOf(category.id), list.map(asRow), counted.map(asRow));
    }
    return {
      panel: { type: 'transactions', href: `/transactions?${params}`, title, rows, count, totalCents },
      ...(reconcile && { say: reconcile.sentence }),
      facts: {
        matches: count >= MATCH_LIMIT ? `${MATCH_LIMIT} or more` : count,
        totalOfMatches: inOut(totalCents),
        rows: list.slice(0, 20).map((t) => ({ date: t.date, name: t.merchant ?? t.name, amount: inOut(t.amountCents), category: t.categoryId === null ? null : nameOf(t.categoryId) })),
        ...(reconcile && {
          note: 'Tally already put both totals, the difference and the merchants that make it in the answer. Do not say any of these figures again or give another total for the same thing.',
          categoryTotal: inOut(reconcile.categoryCents),
          wordsInNameTotal: inOut(reconcile.keywordCents),
          difference: money(Math.abs(reconcile.differenceCents)),
          inNameButOtherCategory: reconcile.elsewhere.map((m) => ({ name: m.name, category: m.category, amount: inOut(m.cents), transactions: m.count })),
          inCategoryWithoutTheWords: reconcile.notNamed.map((m) => ({ name: m.name, amount: inOut(m.cents), transactions: m.count })),
        }),
      },
      brief: reconcile
        ? reconcile.sentence
        : count
          ? `Found ${count >= MATCH_LIMIT ? `${MATCH_LIMIT}+` : count} matching transaction${count === 1 ? '' : 's'}, ${money(Math.abs(totalCents))} in all.`
          : 'No matching transactions.',
    };
  },
};

const makeChange: AgentTool = {
  name: 'make_change',
  description:
    'For anything that adds or changes data: income or spending entered by hand, a category for a charge, a rule, recurring income, marking something as stopped, a mortgage’s balance, rate, payment, escrow or lender, a holding’s shares or cost, a holding entered by hand, an account’s cost basis, which home value counts, the Forecast plan (raises, inflation, returns, retirement age, a future purchase or expense), a new category or property, renaming a category, an account’s nickname or hiding it, an account entered by hand, watching or unwatching a stock, reporting a bug. Pass the person’s own words. It shows cards to confirm; nothing changes until they tap Confirm.',
  parameters: { type: 'OBJECT', properties: { sentence: { type: 'STRING', description: 'What to change, in the person’s own words.' } }, required: ['sentence'] },
  step: () => 'Getting the change ready to confirm',
  async run({ db, userId, today, reader }, args) {
    const sentence = str(args.sentence) ?? '';
    let cards: Card[];
    try {
      cards = await askTally(db, userId, sentence, reader, today);
    } catch (error) {
      // Gemini couldn't read the change: say so plainly, nothing is guessed (QA 2026-12-18).
      if (!(error instanceof AiFailure)) throw error;
      return { facts: { nothingChanged: true, reason: error.message }, brief: CHANGE_NOT_READ };
    }
    const summary = cards.map((c) => ('proposal' in c ? { card: c.proposal.title, details: c.proposal.lines.map((l) => `${l.label}: ${l.value}`) } : { reply: c.reply.text }));
    const proposals = cards.filter((c) => 'proposal' in c).length;
    return {
      cards,
      facts: { cardsToConfirm: summary, note: 'Nothing has changed yet. The person confirms on the card.' },
      brief: proposals ? 'Here’s the change. Check it and tap Confirm; nothing is saved until you do.' : ('reply' in cards[0]! ? cards[0]!.reply.text : 'I couldn’t work out that change.'),
    };
  },
};

export const AGENT_TOOLS: AgentTool[] = [investments, cashFlow, thisWeek, upcoming, netWorth, income, mortgages, connections, forecast, findTransactions, makeChange];

export const toolNamed = (name: string) => AGENT_TOOLS.find((t) => t.name === name);

/** Why this person can't use the tool (its feature is off), or null when they can. */
export function toolOff(tool: AgentTool, features: ReadonlySet<string>): string | null {
  if (!tool.feature || features.has(tool.feature)) return null;
  const label = FEATURES.find((f) => f.key === tool.feature)?.label ?? tool.feature;
  return `${label} is turned off. Turn it on in Settings → Features to ask about it.`;
}

/** The tools in the form Gemini's function calling takes; a tool whose feature is off isn't offered. */
export const geminiTools = (features: ReadonlySet<string>) => [
  {
    functionDeclarations: AGENT_TOOLS.filter((t) => !toolOff(t, features)).map((t) => ({ name: t.name, description: t.description, ...(t.parameters && { parameters: t.parameters }) })),
  },
];
