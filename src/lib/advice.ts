import { ruleTextFor } from '@/server/rule-text';
import { percentText } from './cashflow-insights';

/** One merchant. Only its name, category and rounded amounts leave the app. */
export type MerchantLine = {
  merchant: string;
  category: string;
  payments: number;
  /** Whole dollars. */
  averageDollars: number;
  totalDollars: number;
  recurring: boolean;
};

export type NamedAmount = { name: string; dollars: number };

export type CashFlowSummary = {
  label: string;
  incomeDollars: number;
  spendingDollars: number;
  fixedDollars: number;
  recurringDollars: number;
  incomeBySource: NamedAmount[];
  /** Spending by category, largest first (the rest folded into one line). */
  categories: NamedAmount[];
  fixedLines: MerchantLine[];
  /** The biggest merchants among spending not marked fixed. */
  otherLines: MerchantLine[];
};

export const dollars = (cents: number) => Math.round(cents / 100);
const usd = (n: number) => `${n < 0 ? '-' : ''}$${Math.abs(n).toLocaleString('en-US')}`;

type Row = {
  merchant: string | null;
  name: string;
  categoryName: string | null;
  /** Negative is money out. */
  amountCents: number;
  recurring: boolean;
};

/**
 * Groups transactions by merchant: how many payments, the average and the total, in whole dollars.
 * Bank descriptions, notes, accounts and dates are dropped. Beyond `max` merchants the rest are folded.
 */
export function merchantLines(rows: Row[], max: number): MerchantLine[] {
  const byMerchant = new Map<string, { merchant: string; categories: Map<string, number>; cents: number; payments: number; recurring: boolean }>();
  for (const row of rows) {
    const merchant = ruleTextFor(row) || 'Unknown merchant';
    const key = merchant.toLowerCase();
    const entry = byMerchant.get(key) ?? { merchant, categories: new Map(), cents: 0, payments: 0, recurring: false };
    const category = row.categoryName ?? 'No category';
    entry.categories.set(category, (entry.categories.get(category) ?? 0) + 1);
    entry.cents += -row.amountCents;
    entry.payments += 1;
    entry.recurring ||= row.recurring;
    byMerchant.set(key, entry);
  }
  const all: MerchantLine[] = [...byMerchant.values()]
    .map((e) => ({
      merchant: e.merchant,
      category: [...e.categories.entries()].sort((a, b) => b[1] - a[1])[0]![0],
      payments: e.payments,
      averageDollars: dollars(e.cents / e.payments),
      totalDollars: dollars(e.cents),
      recurring: e.recurring,
    }))
    .sort((a, b) => b.totalDollars - a.totalDollars);
  const shown = all.slice(0, max);
  const rest = all.slice(max);
  if (rest.length > 0) {
    shown.push({
      merchant: `${rest.length} smaller merchants`,
      category: 'Various',
      payments: rest.reduce((s, l) => s + l.payments, 0),
      averageDollars: 0,
      totalDollars: rest.reduce((s, l) => s + l.totalDollars, 0),
      recurring: false,
    });
  }
  return shown;
}

const merchantText = (l: MerchantLine) => {
  const each = l.averageDollars > 0 ? `, about ${usd(l.averageDollars)} each` : '';
  return `- ${l.merchant} | ${l.category} | ${l.payments} payment${l.payments === 1 ? '' : 's'}${each}, ${usd(l.totalDollars)} total${l.recurring ? ' | recurring' : ''}`;
};

/** The exact text sent to the AI, and the same text the user can copy into any AI app. */
export function buildCashFlowPrompt(s: CashFlowSummary): string {
  const leftOver = s.incomeDollars - s.spendingDollars;
  const ofIncome = (n: number) => (s.incomeDollars > 0 ? percentText(n / s.incomeDollars) : 'n/a');
  const ofSpending = (n: number) => (s.spendingDollars > 0 ? percentText(n / s.spendingDollars) : 'n/a');
  return [
    `You are a careful, practical personal-finance assistant. Below is one US household's cash flow for ${s.label}. Amounts are in US dollars, rounded to whole dollars. Fixed costs are bills the household marked as staying about the same each time, plus every mortgage and rent payment. Recurring means it repeats on a schedule.`,
    '',
    'Overview:',
    `- Money in: ${usd(s.incomeDollars)}`,
    `- Money out: ${usd(s.spendingDollars)} (${ofIncome(s.spendingDollars)} of income)`,
    `- Left over: ${usd(leftOver)} (${ofIncome(leftOver)} of income)${leftOver < 0 ? ', which means spending more than came in' : ''}`,
    `- Fixed costs: ${usd(s.fixedDollars)} (${ofIncome(s.fixedDollars)} of income, ${ofSpending(s.fixedDollars)} of spending)`,
    `- Other spending: ${usd(s.spendingDollars - s.fixedDollars)} (${ofIncome(s.spendingDollars - s.fixedDollars)} of income)`,
    `- Recurring expenses: ${usd(s.recurringDollars)} (${ofIncome(s.recurringDollars)} of income)`,
    '',
    'Money in by source:',
    ...(s.incomeBySource.length ? s.incomeBySource.map((i) => `- ${i.name}: ${usd(i.dollars)}`) : ['- none']),
    '',
    'Spending by category (share of spending, share of income):',
    ...(s.categories.length
      ? s.categories.map((c) => `- ${c.name}: ${usd(c.dollars)} (${ofSpending(c.dollars)} of spending, ${ofIncome(c.dollars)} of income)`)
      : ['- none']),
    '',
    'Fixed costs by merchant (merchant | category | payments):',
    ...(s.fixedLines.length ? s.fixedLines.map(merchantText) : ['- none marked as fixed yet']),
    '',
    'Largest other spending by merchant:',
    ...(s.otherLines.length ? s.otherLines.map(merchantText) : ['- none']),
    '',
    'Give 4 to 6 specific suggestions to improve this household\'s cash flow, ordered by likely impact. Cover how heavy the fixed costs are relative to income, the biggest other spending categories, and any recurring costs worth cutting or renegotiating. For each one, name the cost or category it applies to, say what to do, and give a rough saving only if it follows from the figures above. If money out is higher than money in, start with that. Do not invent merchants, numbers or facts that are not listed. Use plain text with short bullet points starting with "-", no tables. Finish with one sentence saying this is general information, not financial advice.',
  ].join('\n');
}
