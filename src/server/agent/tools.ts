import type { Db } from '@/db';
import { categoryLabel } from '@/lib/categories';
import { cashFlowInsights } from '@/lib/cashflow-insights';
import { money, monthLabel, shortDate, timeAgo } from '@/lib/format';
import { incomeDates, FREQUENCY_LABELS } from '@/lib/income';
import { investmentTotals } from '@/lib/investment-totals';
import { netWorthOf } from '@/lib/net-worth';
import { holdingsReturn, rangeStart, seriesReturn } from '@/lib/performance';
import { addDays, monthPeriod, shiftMonth } from '@/lib/periods';
import { summarize } from '@/lib/summary';
import type { Panel } from '@/lib/agent/panels';
import { thin } from '@/lib/agent/panels';
import type { ToolCall } from '@/lib/agent/intent';
import { askTally, type Card, type Reader } from '../assistant';
import { flows, listAccounts, listCategories, listConnections, listTransactions, netWorthByMonth } from '../data';
import { forecastStart } from '../forecast';
import { listIncomeSources } from '../income';
import { listMortgages } from '../loans';
import { spendingForFeed } from '../news';
import { upcomingPredictions } from '../predictions';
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

export type AgentCtx = { db: Db; userId: string; today: string; quotes: QuoteSource; reader: Reader };

export type ToolResult = { facts: unknown; panel?: Panel; cards?: Card[]; brief: string };

type Schema = { type: 'OBJECT'; properties: Record<string, { type: string; description: string }>; required?: string[] };

export type AgentTool = {
  name: ToolCall['tool'];
  description: string;
  parameters?: Schema;
  /** What the chat shows while it runs. */
  step(args: Record<string, unknown>): string;
  run(ctx: AgentCtx, args: Record<string, unknown>): Promise<ToolResult>;
};

const pct = (fraction: number | null, digits = 1) => (fraction === null ? null : `${fraction >= 0 ? '+' : ''}${(fraction * 100).toFixed(digits)}%`);
const share = (part: number, whole: number) => (whole > 0 ? Math.round((part / whole) * 100) : null);
const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : undefined);
const isMonth = (v: string | undefined): v is string => Boolean(v && /^\d{4}-(0[1-9]|1[0-2])$/.test(v));
const isDay = (v: string | undefined): v is string => Boolean(v && /^\d{4}-\d{2}-\d{2}$/.test(v));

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
        gainOverCost: totals.hasCost ? money(totals.gainCents) : 'unknown (no cost basis)',
        gainOverCostPercent: pct(gainPercent),
        pastYearReturnOfTodaysHoldings: pct(yearReturn),
        sp500PastYear: pct(benchReturn),
        shareOfValueInThatReturn: mine.totalCents > 0 ? `${share(mine.coveredCents, mine.totalCents)}%` : null,
        today: { change: money(day.dayChangeCents), percent: `${day.changePercent.toFixed(2)}%`, marketOpen: watch.marketOpen },
        biggestPositions: top.map((t) => ({ symbol: t.symbol, name: t.name, value: money(t.valueCents), share: `${share(t.valueCents, totals.valueCents)}%`, today: t.changePercent === null ? null : `${t.changePercent.toFixed(2)}%` })),
        biggestMovesToday: movers.map((m) => ({ symbol: m.symbol, today: `${m.quote!.changePercent.toFixed(2)}%`, change: m.dayChangeCents === null ? null : money(m.dayChangeCents) })),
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
  parameters: { type: 'OBJECT', properties: { month: { type: 'STRING', description: 'The month as YYYY-MM. Leave out for this month.' } } },
  step: (args) => `Reading ${isMonth(str(args.month)) ? monthPeriod(str(args.month)!).label : 'this month'}’s cash flow`,
  async run({ db, today }, args) {
    const thisMonth = today.slice(0, 7);
    const asked = str(args.month);
    const month = isMonth(asked) && asked <= thisMonth ? asked : thisMonth;
    const period = monthPeriod(month);
    const [rows, before, nameOf] = await Promise.all([
      flows(db, period.from, period.to),
      flows(db, monthPeriod(shiftMonth(month, -3)).from, monthPeriod(shiftMonth(month, -1)).to),
      categoryNamer(db),
    ]);
    const s = summarize(rows);
    const ins = cashFlowInsights(rows);
    const monthsBefore = new Set(before.filter((r) => r.kind === 'expense').map((r) => r.month)).size;
    const usual = monthsBefore ? Math.round(summarize(before).spending / monthsBefore) : null;
    const soFar = month === thisMonth;
    const categories = ins.categories.slice(0, 10).map((c) => ({ name: nameOf(c.categoryId), cents: c.cents, share: c.ofSpending }));
    const href = `/cash-flow?m=${month}`;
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
        period: soFar ? `${period.label}, through ${shortDate(today)} (month not over)` : period.label,
        income: money(s.income),
        spending: money(s.spending),
        leftOver: money(s.net),
        savingsRate: pct(ins.leftOverOfIncome, 0),
        usualMonthSpending: usual === null ? null : money(usual),
        jobIncome: money(s.job),
        businessInvestment: { income: money(s.rentalIncome), costs: money(s.rentalCosts), net: money(s.rentalNet) },
        cardBenefits: money(s.benefits),
        businessCosts: money(s.business),
        personalSpending: money(s.personal),
        fixedCosts: money(s.fixed),
        recurring: money(s.recurring),
        topCategories: categories.map((c) => ({ name: c.name, amount: money(c.cents), shareOfSpending: c.share === null ? null : `${Math.round(c.share * 100)}%` })),
      },
      brief:
        `${soFar ? `So far in ${period.label}` : `In ${period.label}`} you spent ${money(s.spending)}` +
        (usual !== null ? ` (a usual month is about ${money(usual)})` : '') +
        ` and brought in ${money(s.income)}` +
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
    const outCents = list.filter((p) => p.amountCents < 0).reduce((s, p) => s - p.amountCents, 0);
    const inCents = list.filter((p) => p.amountCents > 0).reduce((s, p) => s + p.amountCents, 0);
    const rows = list.map((p) => ({ date: p.date, label: p.label, amountCents: p.amountCents, approximate: p.approximate }));
    return {
      panel: { type: 'upcoming', href: `/upcoming?days=${days}`, days, rows: rows.slice(0, 12), outCents, inCents },
      facts: {
        days,
        goingOut: money(outCents),
        comingIn: money(inCents),
        items: rows.slice(0, 30).map((r) => ({ date: r.date, name: r.label, amount: money(r.amountCents), approximate: r.approximate })),
      },
      brief: list.length
        ? `In the next ${days} days ${list.filter((p) => p.amountCents < 0).length} bills come to ${money(outCents)}, and ${money(inCents)} is expected in.`
        : `Nothing is expected in the next ${days} days.`,
    };
  },
};

const netWorth: AgentTool = {
  name: 'net_worth',
  description: 'Net worth: assets minus debts from every visible account, by type, and the last 12 months’ trend. Use for net worth, assets, debts.',
  step: () => 'Adding up your accounts',
  async run({ db }) {
    const [accounts, history] = await Promise.all([listAccounts(db), netWorthByMonth(db, 12)]);
    const t = netWorthOf(accounts);
    const byType = new Map<string, number>();
    for (const a of accounts.filter((x) => !x.hidden)) byType.set(a.type, (byType.get(a.type) ?? 0) + a.balanceCents);
    const yearAgo = history[0]?.cents;
    return {
      panel: { type: 'networth', href: '/accounts', ...t, line: history },
      facts: {
        netWorth: money(t.netWorthCents),
        assets: money(t.assetsCents),
        debts: money(t.debtsCents),
        byAccountType: [...byType].map(([type, cents]) => ({ type, total: money(cents) })),
        trend: history.map((p) => ({ month: p.month, netWorth: money(p.cents) })),
      },
      brief:
        `Your net worth is ${money(t.netWorthCents)}: ${money(t.assetsCents)} in assets and ${money(Math.abs(t.debtsCents))} in debts` +
        (yearAgo !== undefined && history.length > 1 ? `, ${t.netWorthCents >= yearAgo ? 'up' : 'down'} from ${money(yearAgo)} in ${monthLabel(history[0]!.month)}.` : '.'),
    };
  },
};

const income: AgentTool = {
  name: 'income',
  description: 'Expected income (paychecks and other sources entered on the Income tab, with the next date) and income counted so far this month. Use for paychecks, salary, deposits.',
  step: () => 'Checking your income',
  async run({ db, today }) {
    const month = monthPeriod(today.slice(0, 7));
    const [sources, rows] = await Promise.all([listIncomeSources(db), flows(db, month.from, month.to)]);
    const list = sources
      .filter((s) => s.enabled)
      .map((s) => ({ name: s.name, amountCents: s.amountCents, frequency: FREQUENCY_LABELS[s.frequency], next: incomeDates(s, today, addDays(today, 400))[0] ?? null }));
    const s = summarize(rows);
    return {
      panel: { type: 'income', href: '/income', sources: list, monthCents: s.income, monthLabel: month.label },
      facts: {
        expectedSources: list.map((x) => ({ name: x.name, amount: money(x.amountCents), how: x.frequency, next: x.next })),
        thisMonthSoFar: { total: money(s.income), job: money(s.job), businessInvestment: money(s.rentalIncome), cardBenefits: money(s.benefits) },
      },
      brief: `So far in ${month.label} ${money(s.income)} came in, ${money(s.job)} of it from jobs.`,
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
  description: 'The starting point of the Forecast: average monthly income and spending lately, what that saves, and today’s cash, investments, real estate and debts. Use for "am I on track", saving and the future.',
  step: () => 'Reading your forecast',
  async run({ db, today }) {
    const f = await forecastStart(db, today);
    const incomeCents = f.jobIncomeCents + f.otherIncomeCents;
    const savedCents = incomeCents - f.spendingCents;
    const mortgageCents = f.mortgages.reduce((s, m) => s + m.balanceCents, 0);
    const netWorthCents = f.cashCents + f.investCents + f.realEstateCents - f.otherDebtCents - mortgageCents;
    return {
      panel: { type: 'forecast', href: '/forecast', incomeCents, spendingCents: f.spendingCents, savedCents, months: f.averagedMonths, netWorthCents },
      facts: {
        averagedOverMonths: f.averagedMonths,
        monthlyIncome: money(incomeCents),
        monthlySpending: money(f.spendingCents),
        monthlySaved: money(savedCents),
        cash: money(f.cashCents),
        investments: money(f.investCents),
        realEstate: money(f.realEstateCents),
        mortgages: money(mortgageCents),
        otherDebts: money(f.otherDebtCents),
      },
      brief: `Lately you bring in about ${money(incomeCents)} a month and spend ${money(f.spendingCents)}, so about ${money(savedCents)} a month is left to save.`,
    };
  },
};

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
  async run({ db }, args) {
    const q = str(args.query)?.slice(0, 80);
    const from = isDay(str(args.from)) ? str(args.from) : undefined;
    const to = isDay(str(args.to)) ? str(args.to) : undefined;
    const [list, nameOf] = await Promise.all([listTransactions(db, { q, from, to, limit: 100 }), categoryNamer(db)]);
    const rows = list.slice(0, 8).map((t) => ({ id: t.id, date: t.date, name: t.merchant ?? t.name, amountCents: t.amountCents, category: t.categoryId === null ? null : nameOf(t.categoryId), account: t.accountName }));
    const count = list.length;
    const totalCents = list.reduce((s, t) => s + t.amountCents, 0);
    const params = new URLSearchParams({ ...(q && { q }), ...(from && { from }), ...(to && { to }) });
    const title = q ? `“${q}”` : 'Transactions';
    return {
      panel: { type: 'transactions', href: `/transactions?${params}`, title, rows, count, totalCents },
      facts: {
        matches: count >= 100 ? '100 or more' : count,
        totalOfMatches: money(totalCents),
        rows: list.slice(0, 20).map((t) => ({ date: t.date, name: t.merchant ?? t.name, amount: money(t.amountCents), category: t.categoryId === null ? null : nameOf(t.categoryId) })),
      },
      brief: count ? `Found ${count >= 100 ? '100+' : count} matching transaction${count === 1 ? '' : 's'}, ${money(Math.abs(totalCents))} in all.` : 'No matching transactions.',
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
    const cards = await askTally(db, userId, sentence, reader, today);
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

/** The tools in the form Gemini's function calling takes. */
export const geminiTools = () => [
  {
    functionDeclarations: AGENT_TOOLS.map((t) => ({ name: t.name, description: t.description, ...(t.parameters && { parameters: t.parameters }) })),
  },
];
