import { and, eq } from 'drizzle-orm';
import { holdingOverrides, homeDetails, manualHoldings } from '@/db/schema';
import { longDate, money } from '@/lib/format';
import { parseDate } from '@/lib/assistant/dates';
import type { Draft, HomeValueSource } from '@/lib/assistant/draft';
import { bestMatches } from '@/lib/assistant/match';
import type { ForecastEvent, ForecastPlan } from '@/lib/forecast';
import { listAccounts, listHoldings } from '../data';
import { getPlan, savePlan } from '../forecast';
import { clearHoldingOverride, setHoldingOverride } from '../holding-overrides';
import { setHomeValueSource } from '../homes';
import { listMortgages, updateMortgage, type MortgageInput } from '../loans';
import { addManualHolding, deleteManualHolding, updateManualHolding, type ManualHoldingInput } from '../manual-holdings';
import { setAccountCostBasis, type CostBasisInput } from '../mutations';
import { changeLine, pickOne } from './shared';
import { notReady, type Ctx, type Line, type Proposal, type Tool } from './types';

/**
 * Ask Tally, version 2: mortgages, holdings, home values and the Forecast plan. Each reads what is
 * there now and changes only what the person named, through the same functions the forms use.
 */

const card = (title: string, confirmLabel: string): Proposal => ({ title, lines: [], warnings: [], confirmLabel, danger: false, ready: true });
const shares = (n: number | null | undefined) => (n === null || n === undefined ? '—' : n.toLocaleString('en-US', { maximumFractionDigits: 4 }));
const pct = (n: number) => `${n.toLocaleString('en-US', { maximumFractionDigits: 3 })}%`;
const orNone = (cents: number | null | undefined) => (cents === null || cents === undefined ? '—' : money(cents));

/* ---------- Mortgage ---------- */

type MortgageDraft = Extract<Draft, { tool: 'editMortgage' }>;
type MortgageArgs = { accountId: number; name: string; input: MortgageInput; before: MortgageInput };

const mortgageInputOf = (m: Awaited<ReturnType<typeof listMortgages>>[number]): MortgageInput => ({
  name: m.name,
  lender: m.lender,
  ratePercent: m.ratePercent,
  paymentCents: m.paymentCents,
  escrowCents: m.escrowCents,
  paymentDay: m.paymentDay,
  balanceCents: m.statementBalanceCents,
  balanceDate: m.statementDate,
  propertyId: m.propertyId,
});

export const editMortgage: Tool<MortgageDraft, MortgageArgs> = {
  async resolve(ctx, d, ch) {
    const all = await listMortgages(ctx.db, ctx.today);
    if (!all.length) return { reply: { text: 'There are no mortgages entered by hand yet.', href: '/mortgages', linkLabel: 'Open Mortgages' } };
    const matches = d.mortgage ? bestMatches(d.mortgage, all, (m) => [m.name, m.propertyName ?? '', m.lender ?? '']) : all;
    if (!matches.length) return { reply: { text: `I couldn't find a mortgage called “${d.mortgage}”.`, href: '/mortgages', linkLabel: 'Open Mortgages' } };
    const { picked, targets } = pickOne(matches, ch, (m) => String(m.accountId), (m) => ({ label: m.name, detail: `${m.propertyName ?? m.lender ?? 'Mortgage'} · owes ${money(m.balanceCents)}` }));
    const base = { ...card('Update mortgage', 'Save mortgage'), targets };
    if (!picked) return { proposal: { ...base, ...notReady('Pick which mortgage') } };

    const before = mortgageInputOf(picked);
    const input: MortgageInput = { ...before };
    if (d.balanceCents !== undefined) {
      input.balanceCents = d.balanceCents;
      input.balanceDate = parseDate(d.dateText, ctx.today, 'past') ?? ctx.today;
    }
    if (d.ratePercent !== undefined) input.ratePercent = d.ratePercent;
    if (d.paymentCents !== undefined) input.paymentCents = d.paymentCents;
    if (d.escrowCents !== undefined) input.escrowCents = d.escrowCents;
    if (d.paymentDay !== undefined) input.paymentDay = d.paymentDay;
    if (d.lender !== undefined) input.lender = d.lender;

    const lines: Line[] = [
      ...changeLine('Balance', `${money(before.balanceCents)} on ${longDate(before.balanceDate)}`, `${money(input.balanceCents)} on ${longDate(input.balanceDate)}`),
      ...changeLine('Rate', pct(before.ratePercent), pct(input.ratePercent)),
      ...changeLine('Payment (principal + interest)', money(before.paymentCents), money(input.paymentCents)),
      ...changeLine('Escrow', money(before.escrowCents), money(input.escrowCents)),
      ...changeLine('Due day', String(before.paymentDay), String(input.paymentDay)),
      ...changeLine('Lender', before.lender ?? '—', input.lender ?? '—'),
    ];
    if (!lines.length) {
      return { reply: { text: `Say what to change on ${picked.name}: the balance (and as of when), rate, payment, escrow, due day or lender.`, href: '/mortgages', linkLabel: 'Open Mortgages' } };
    }
    const warnings = d.balanceCents !== undefined && !d.dateText ? ['No date was given for the balance, so it is as of today.'] : [];
    return {
      proposal: { ...base, lines: [{ label: 'Mortgage', value: picked.name }, ...lines], warnings },
      args: { accountId: picked.accountId, name: picked.name, input, before },
    };
  },
  async apply(ctx, a) {
    await updateMortgage(ctx.db, a.accountId, a.input);
    return { result: `Updated ${a.name}.`, undo: { accountId: a.accountId, input: a.before } };
  },
  async undo(ctx, data: { accountId: number; input: MortgageInput }) {
    await updateMortgage(ctx.db, data.accountId, data.input);
    return 'Put the mortgage back as it was.';
  },
};

/* ---------- Investment accounts ---------- */

const isInvestment = (a: { type: string }) => a.type === 'investment' || a.type === 'retirement';

async function investmentAccounts(ctx: Ctx) {
  return (await listAccounts(ctx.db)).filter((a) => isInvestment(a) && !a.hidden);
}

const accountLabels = (a: { name: string; originalName: string; institutionName: string | null; mask: string | null }) => [
  a.name,
  a.originalName,
  `${a.institutionName ?? ''} ${a.name}`,
  a.mask ?? '',
];

/* ---------- A brokerage holding: your shares and cost ---------- */

type SetHoldingDraft = Extract<Draft, { tool: 'setHolding' }>;
type SetHoldingArgs = { accountId: number; securityId: number; label: string; quantity: number | null; costTotalCents: number | null; costPerShare: number | null };
type OverrideRow = typeof holdingOverrides.$inferSelect;

async function overrideOf(ctx: Ctx, accountId: number, securityId: number): Promise<OverrideRow | undefined> {
  const [row] = await ctx.db
    .select()
    .from(holdingOverrides)
    .where(and(eq(holdingOverrides.accountId, accountId), eq(holdingOverrides.securityId, securityId)));
  return row;
}

export const setHolding: Tool<SetHoldingDraft, SetHoldingArgs> = {
  async resolve(ctx, d, ch) {
    let all = (await listHoldings(ctx.db)).filter((h) => !h.isCash);
    if (d.account) {
      const accounts = bestMatches(d.account, all, (h) => [h.accountName, `${h.institutionName ?? ''} ${h.accountName}`]);
      if (accounts.length) all = accounts;
    }
    const ticker = d.holding.toUpperCase();
    const exact = all.filter((h) => h.ticker?.toUpperCase() === ticker);
    const matches = exact.length ? exact : bestMatches(d.holding, all, (h) => [h.ticker ?? '', h.name ?? '']);
    if (!matches.length) {
      return { reply: { text: `I couldn't find ${d.holding} in what your brokerages send. A holding you entered by hand is changed on Investments.`, href: '/investments', linkLabel: 'Open Investments' } };
    }
    // Asked before which holding, so a pick isn't followed by "say the shares".
    if (d.shares === undefined && d.costPerShare === undefined && d.costTotalCents === undefined) {
      const name = matches[0]!.ticker ?? matches[0]!.name ?? d.holding;
      return { reply: { text: `Say the shares you own, or what you paid (in total or per share), for ${name}.` } };
    }
    const key = (h: (typeof matches)[number]) => `${h.accountId}:${h.securityId}`;
    const { picked, targets } = pickOne(matches, ch, key, (h) => ({ label: `${h.ticker ?? ''} ${h.name ?? ''}`.trim(), detail: `${h.accountName} · ${shares(h.quantity)} shares`, amountCents: h.valueCents }));
    const base = { ...card('Correct a holding', 'Save holding'), targets };
    if (!picked) return { proposal: { ...base, ...notReady('Pick which holding') } };

    const existing = await overrideOf(ctx, picked.accountId, picked.securityId);
    const quantity = d.shares ?? existing?.quantity ?? null;
    const sharesNow = quantity ?? picked.quantity;
    const costTotalCents = d.costTotalCents ?? (d.costPerShare === undefined ? (existing?.costBasisCents ?? null) : null);
    const costPerShare = d.costTotalCents === undefined ? (d.costPerShare ?? null) : null;
    const newCost = costTotalCents ?? (costPerShare === null ? null : Math.round(costPerShare * sharesNow * 100));
    const label = `${picked.ticker ?? ''} ${picked.name ?? ''}`.trim();
    return {
      proposal: {
        ...base,
        lines: [
          { label: 'Holding', value: `${label} · ${picked.accountName}` },
          ...changeLine('Shares', shares(picked.quantity), shares(sharesNow)),
          ...changeLine('Cost basis', orNone(picked.costBasisCents), orNone(newCost ?? picked.costBasisCents)),
        ],
        warnings: ['If the brokerage’s cash is off too, fix the cash row on Investments.'],
      },
      args: { accountId: picked.accountId, securityId: picked.securityId, label, quantity, costTotalCents, costPerShare },
    };
  },
  async apply(ctx, a) {
    const existing = await overrideOf(ctx, a.accountId, a.securityId);
    const cost = a.costTotalCents !== null ? { totalCents: a.costTotalCents } : a.costPerShare !== null ? { perShare: a.costPerShare } : null;
    await setHoldingOverride(ctx.db, a.accountId, a.securityId, { quantity: a.quantity, cost });
    return {
      result: `Saved your numbers for ${a.label}.`,
      undo: { accountId: a.accountId, securityId: a.securityId, before: existing ? { quantity: existing.quantity, costBasisCents: existing.costBasisCents } : null },
    };
  },
  async undo(ctx, data: { accountId: number; securityId: number; before: { quantity: number | null; costBasisCents: number | null } | null }) {
    if (!data.before) await clearHoldingOverride(ctx.db, data.accountId, data.securityId);
    else {
      const { quantity, costBasisCents } = data.before;
      await setHoldingOverride(ctx.db, data.accountId, data.securityId, { quantity, cost: costBasisCents === null ? null : { totalCents: costBasisCents } });
    }
    return 'Put the holding back as it was.';
  },
};

/* ---------- A holding you enter by hand ---------- */

type AddHoldingDraft = Extract<Draft, { tool: 'addHolding' }>;
type AddHoldingArgs = { accountId: number; accountName: string; existingId: number | null; input: ManualHoldingInput };
type ManualRow = typeof manualHoldings.$inferSelect;

const looksLikeTicker = (text: string) => /^[A-Za-z]{1,5}([.-][A-Za-z])?$/.test(text);

export const addHolding: Tool<AddHoldingDraft, AddHoldingArgs> = {
  async resolve(ctx, d, ch) {
    const every = await investmentAccounts(ctx);
    if (!every.length) return { reply: { text: 'There are no investment or retirement accounts to add a holding to.' } };
    // Like Investments: a holding you enter shows only for an account its brokerage sends no holdings for.
    const reported = new Set((await listHoldings(ctx.db)).map((h) => h.accountId));
    const named = d.account ? bestMatches(d.account, every, accountLabels) : every;
    if (!named.length) return { reply: { text: `I couldn't find an investment account called “${d.account}”.`, href: '/investments', linkLabel: 'Open Investments' } };
    const matches = named.filter((a) => !reported.has(a.id));
    if (!matches.length) {
      const one = d.account && named.length === 1 ? named[0]! : null;
      return {
        reply: {
          text: one
            ? `${one.name}'s holdings come from ${one.institutionName ?? 'its brokerage'}, so one entered by hand wouldn't show. To fix what it reports, say the shares or cost, like “I have 10 shares of ${d.holding} in ${one.name}”.`
            : 'Every investment account here gets its holdings from its brokerage, so one entered by hand wouldn’t show. To fix what a brokerage reports, say the shares or cost of the holding.',
          href: '/investments',
          linkLabel: 'Open Investments',
        },
      };
    }
    const { picked, targets } = pickOne(matches, ch, (a) => String(a.id), (a) => ({ label: a.name, detail: a.institutionName ?? '', amountCents: a.balanceCents }));
    const base = { ...card('Add a holding', 'Add holding'), targets };
    if (!picked) return { proposal: { ...base, ...notReady('Pick which account') } };
    if (d.percent === undefined || d.percent <= 0) {
      return { reply: { text: `Say what share of ${picked.name} it is, like “${d.holding} at 60% of ${picked.name}”.` } };
    }

    const ticker = (d.ticker ?? (looksLikeTicker(d.holding) ? d.holding : null))?.toUpperCase() ?? null;
    const inAccount: ManualRow[] = await ctx.db.select().from(manualHoldings).where(eq(manualHoldings.accountId, picked.id));
    const same = inAccount.find((h) => (ticker && h.ticker === ticker) || h.name.toLowerCase() === d.holding.toLowerCase());
    const others = inAccount.filter((h) => h !== same).reduce((s, h) => s + h.percent, 0);
    const input: ManualHoldingInput = { name: same?.name ?? d.holding, ticker: ticker ?? same?.ticker ?? null, type: same?.type ?? null, percent: d.percent, shares: d.shares ?? same?.shares ?? null };
    const valueCents = Math.round((picked.balanceCents * d.percent) / 100);
    const warnings = others + d.percent > 100.001 ? [`With this, the holdings in ${picked.name} add up to ${pct(others + d.percent)}, over 100%.`] : [];
    return {
      proposal: {
        ...base,
        title: same ? 'Change a holding' : 'Add a holding',
        confirmLabel: same ? 'Save holding' : 'Add holding',
        lines: [
          { label: 'Account', value: picked.name },
          { label: 'Holding', value: `${input.ticker ? `${input.ticker} · ` : ''}${input.name}` },
          ...(same ? changeLine('Share of account', pct(same.percent), pct(d.percent)) : [{ label: 'Share of account', value: `${pct(d.percent)} · about ${money(valueCents)}` }]),
          ...(input.shares !== null ? [{ label: 'Shares', value: shares(input.shares) }] : []),
        ],
        warnings,
      },
      args: { accountId: picked.id, accountName: picked.name, existingId: same?.id ?? null, input },
    };
  },
  async apply(ctx, a) {
    if (a.existingId !== null) {
      const [before] = await ctx.db.select().from(manualHoldings).where(eq(manualHoldings.id, a.existingId));
      if (!before) throw new Error('That holding is gone. Ask again.');
      await updateManualHolding(ctx.db, a.existingId, a.input);
      const { name, ticker, type, percent, shares: s } = before;
      return { result: `Changed ${a.input.name} in ${a.accountName}.`, undo: { id: a.existingId, before: { name, ticker, type, percent, shares: s } } };
    }
    const id = await addManualHolding(ctx.db, a.accountId, a.input);
    return { result: `Added ${a.input.name} to ${a.accountName}.`, undo: { id, before: null } };
  },
  async undo(ctx, data: { id: number; before: ManualHoldingInput | null }) {
    if (data.before) await updateManualHolding(ctx.db, data.id, data.before);
    else await deleteManualHolding(ctx.db, data.id);
    return data.before ? 'Put the holding back as it was.' : 'Removed the holding.';
  },
};

/* ---------- What you put into an account ---------- */

type CostDraft = Extract<Draft, { tool: 'setCostBasis' }>;
type CostArgs = { accountId: number; name: string; basis: Exclude<CostBasisInput, null> };

const basisOf = (a: { costBasisCents: number | null; costShares: number | null; costAvgPrice: number | null }): CostBasisInput =>
  a.costShares !== null && a.costAvgPrice !== null ? { shares: a.costShares, avgPrice: a.costAvgPrice } : a.costBasisCents !== null ? { totalCents: a.costBasisCents } : null;

export const setCostBasis: Tool<CostDraft, CostArgs> = {
  async resolve(ctx, d, ch) {
    const all = await investmentAccounts(ctx);
    const matches = d.account ? bestMatches(d.account, all, accountLabels) : all;
    if (!matches.length) return { reply: { text: `I couldn't find an investment account called “${d.account}”.`, href: '/investments', linkLabel: 'Open Investments' } };
    const { picked, targets } = pickOne(matches, ch, (a) => String(a.id), (a) => ({ label: a.name, detail: a.institutionName ?? '', amountCents: a.balanceCents }));
    const base = { ...card('Set what you put in', 'Save cost basis'), targets };
    if (!picked) return { proposal: { ...base, ...notReady('Pick which account') } };
    const basis: CostBasisInput =
      d.costTotalCents !== undefined
        ? { totalCents: d.costTotalCents }
        : d.shares !== undefined && d.avgPrice !== undefined && d.shares > 0 && d.avgPrice > 0
          ? { shares: d.shares, avgPrice: d.avgPrice }
          : null;
    if (!basis) return { reply: { text: `Say the total you put into ${picked.name}, or the shares and average cost per share.` } };
    const after = 'totalCents' in basis ? basis.totalCents : Math.round(basis.shares * basis.avgPrice * 100);
    return {
      proposal: {
        ...base,
        lines: [
          { label: 'Account', value: picked.name },
          { label: 'Cost basis', before: orNone(picked.costBasisCents), value: money(after) },
          { label: 'Balance', value: money(picked.balanceCents) },
        ],
      },
      args: { accountId: picked.id, name: picked.name, basis },
    };
  },
  async apply(ctx, a) {
    const [before] = (await listAccounts(ctx.db)).filter((x) => x.id === a.accountId);
    if (!before) throw new Error('That account is gone. Ask again.');
    await setAccountCostBasis(ctx.db, a.accountId, a.basis);
    return { result: `Saved what you put into ${a.name}.`, undo: { accountId: a.accountId, before: basisOf(before) } };
  },
  async undo(ctx, data: { accountId: number; before: CostBasisInput }) {
    await setAccountCostBasis(ctx.db, data.accountId, data.before);
    return 'Put the cost basis back as it was.';
  },
};

/* ---------- Which home value counts ---------- */

type HomeDraft = Extract<Draft, { tool: 'chooseHomeValue' }>;
type HomeArgs = { homeAccountId: number; name: string; source: HomeValueSource };

const SOURCE_LABELS: Record<HomeValueSource, string> = { manual: 'Your own value', rentcast: 'RentCast estimate', county: 'County value' };

export const chooseHomeValue: Tool<HomeDraft, HomeArgs> = {
  async resolve(ctx, d, ch) {
    const homes = (await listMortgages(ctx.db, ctx.today)).filter((m) => m.home);
    if (!homes.length) return { reply: { text: 'None of your mortgages has a home with values yet.', href: '/mortgages', linkLabel: 'Open Mortgages' } };
    const matches = d.home ? bestMatches(d.home, homes, (m) => [m.name, m.propertyName ?? '', m.home?.address ?? '']) : homes;
    if (!matches.length) return { reply: { text: `I couldn't find a home called “${d.home}”.`, href: '/mortgages', linkLabel: 'Open Mortgages' } };
    const { picked, targets } = pickOne(matches, ch, (m) => String(m.home!.accountId), (m) => ({ label: m.propertyName ?? m.name, detail: m.home!.address ?? m.name, amountCents: m.home!.valueCents }));
    const base = { ...card('Choose the home value', 'Use this value'), targets };
    if (!picked) return { proposal: { ...base, ...notReady('Pick which home') } };
    const home = picked.home!;
    if (!d.source) return { reply: { text: 'Say which value to count: your own, the RentCast estimate or the county value.' } };
    const values: Record<HomeValueSource, number | null> = { manual: home.manualValueCents, rentcast: home.estimateCents, county: home.countyValueCents };
    const name = picked.propertyName ?? picked.name;
    const warnings =
      values[d.source] === null
        ? [`There is no ${SOURCE_LABELS[d.source].toLowerCase()} for ${name} yet, so Tally keeps counting another value until there is one.`]
        : d.source === 'rentcast'
          ? ['Getting a fresh RentCast estimate stays a button on Mortgages, because of the free monthly limit.']
          : [];
    return {
      proposal: {
        ...base,
        lines: [
          { label: 'Home', value: home.address ? `${name} · ${home.address}` : name },
          {
            label: 'Counts in net worth',
            before: `${SOURCE_LABELS[home.valueSource as HomeValueSource]} · ${orNone(values[home.valueSource as HomeValueSource])}`,
            value: `${SOURCE_LABELS[d.source]} · ${orNone(values[d.source])}`,
          },
        ],
        warnings,
      },
      args: { homeAccountId: home.accountId, name, source: d.source },
    };
  },
  async apply(ctx, a) {
    const [before] = await ctx.db.select({ source: homeDetails.valueSource }).from(homeDetails).where(eq(homeDetails.accountId, a.homeAccountId));
    if (!before) throw new Error('That home is gone. Ask again.');
    await setHomeValueSource(ctx.db, a.homeAccountId, a.source);
    return { result: `${a.name} now counts the ${SOURCE_LABELS[a.source].toLowerCase()}.`, undo: { homeAccountId: a.homeAccountId, source: before.source } };
  },
  async undo(ctx, data: { homeAccountId: number; source: HomeValueSource }) {
    await setHomeValueSource(ctx.db, data.homeAccountId, data.source);
    return 'Counting the earlier value again.';
  },
};

/* ---------- Forecast plan ---------- */

type ForecastDraft = Extract<Draft, { tool: 'editForecast' }>;
type PlanFields = Pick<ForecastPlan, 'raisePct' | 'inflationPct' | 'investReturnPct' | 'retireAge'>;
type ForecastArgs = { fields: Partial<PlanFields>; event: Omit<ForecastEvent, 'id'> | null };

const FIELD_LABELS: Record<keyof PlanFields, string> = { raisePct: 'Yearly raise', inflationPct: 'Spending rises', investReturnPct: 'Investment return', retireAge: 'Retire at' };
const fieldText = (k: keyof PlanFields, v: number) => (k === 'retireAge' ? String(v) : `${pct(v)} a year`);
const eventText = (e: Omit<ForecastEvent, 'id'>) =>
  `${e.label}: ${e.amountCents > 0 ? '+' : ''}${money(e.amountCents)}${e.kind === 'monthly' ? ` a month from ${e.year}${e.endYear ? ` to ${e.endYear}` : ''}` : ` in ${e.year}`}`;

export const editForecast: Tool<ForecastDraft, ForecastArgs> = {
  async resolve(ctx, d) {
    const plan = await getPlan(ctx.db);
    const fields: Partial<PlanFields> = {};
    for (const k of Object.keys(FIELD_LABELS) as (keyof PlanFields)[]) if (d[k] !== undefined && d[k] !== plan[k]) fields[k] = d[k];
    const lines: Line[] = (Object.keys(fields) as (keyof PlanFields)[]).map((k) => ({ label: FIELD_LABELS[k], before: fieldText(k, plan[k]), value: fieldText(k, fields[k]!) }));
    let event: ForecastArgs['event'] = null;
    if (d.event) {
      const year = d.event.year ?? Number(ctx.today.slice(0, 4));
      if (d.event.amountCents === undefined) return { reply: { text: `Say how much ${d.event.label} is, and whether it is money in or out.` } };
      event = { label: d.event.label, year, kind: d.event.kind, amountCents: d.event.amountCents, endYear: d.event.kind === 'monthly' ? (d.event.endYear ?? null) : null };
      if (plan.events.length >= 50) return { reply: { text: 'The Forecast plan already has 50 events. Remove one on Forecast first.', href: '/forecast', linkLabel: 'Open Forecast' } };
      lines.push({ label: 'Add event', value: eventText(event) });
    }
    if (!lines.length) return { reply: { text: 'Say what to change in the Forecast plan: raises, how fast spending rises, investment return, when you retire, or an event like “a $40k car in 2028”.' } };
    const warnings = event && !d.event?.year ? [`No year was given, so it is in ${event.year}.`] : [];
    return { proposal: { ...card('Update the Forecast plan', 'Save plan'), lines, warnings }, args: { fields, event } };
  },
  async apply(ctx, a) {
    const plan = await getPlan(ctx.db);
    const before: Partial<PlanFields> = Object.fromEntries((Object.keys(a.fields) as (keyof PlanFields)[]).map((k) => [k, plan[k]]));
    const event: ForecastEvent | null = a.event && { id: `ask-${Date.now().toString(36)}`, ...a.event };
    await savePlan(ctx.db, { ...plan, ...a.fields, events: event ? [...plan.events, event] : plan.events }, ctx.today);
    return { result: event ? `Added ${event.label} to the Forecast plan.` : 'Updated the Forecast plan.', undo: { before, eventId: event?.id ?? null } };
  },
  async undo(ctx, data: { before: Partial<PlanFields>; eventId: string | null }) {
    // Only what this card changed goes back, so later edits to the plan stay.
    const plan = await getPlan(ctx.db);
    await savePlan(ctx.db, { ...plan, ...data.before, events: plan.events.filter((e) => e.id !== data.eventId) }, ctx.today);
    return 'Put the Forecast plan back as it was.';
  },
};
