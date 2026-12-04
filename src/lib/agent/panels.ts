/**
 * The pieces of Tally the agent shows inside an answer (bug #35). Each one is a small, typed summary
 * of a page, made on the server from the same functions the page uses, with a link to open the page.
 * They are saved with the answer (agent_messages.panels), so a panel must stay plain JSON.
 */

export type MoneyRow = { name: string; cents: number };

export type InvestmentsPanel = {
  type: 'investments';
  href: string;
  valueCents: number;
  /** Value minus cost, for positions with a cost basis; null when none has one. */
  gainCents: number | null;
  gainPercent: number | null;
  /** Today's holdings over the past year (fraction, 0.08 = +8 %), and the benchmark's. */
  yearReturn: number | null;
  benchReturn: number | null;
  benchLabel: string;
  /** Up to 40 points each, for the little chart: fractions from the start of the year back. */
  line: number[] | null;
  benchLine: number[] | null;
  dayChangeCents: number;
  dayChangePercent: number;
  /** Biggest positions, with today's move. */
  top: { symbol: string; name: string; valueCents: number; changePercent: number | null }[];
};

export type CashFlowPanel = {
  type: 'cashflow';
  href: string;
  label: string;
  incomeCents: number;
  spendingCents: number;
  leftOverCents: number;
  /** Average monthly spending over the three months before, when there is history. */
  usualSpendingCents: number | null;
  categories: (MoneyRow & { share: number | null })[];
};

export type WeekPanel = {
  type: 'week';
  href: string;
  from: string;
  to: string;
  spentCents: number;
  usualCents: number;
  incomeCents: number;
  categories: (MoneyRow & { usualCents: number })[];
  biggest: (MoneyRow & { date: string })[];
};

export type UpcomingPanel = {
  type: 'upcoming';
  href: string;
  days: number;
  rows: { date: string; label: string; amountCents: number; approximate: boolean }[];
  outCents: number;
  inCents: number;
};

export type NetWorthPanel = {
  type: 'networth';
  href: string;
  netWorthCents: number;
  assetsCents: number;
  debtsCents: number;
  line: { month: string; cents: number }[];
};

export type TransactionsPanel = {
  type: 'transactions';
  href: string;
  title: string;
  rows: { id: number; date: string; name: string; amountCents: number; category: string | null; account: string }[];
  /** All matches, not just the rows listed. */
  count: number;
  /** Money in minus money out across the listed rows. */
  totalCents: number;
};

export type IncomePanel = {
  type: 'income';
  href: string;
  sources: { name: string; amountCents: number; frequency: string; next: string | null }[];
  /** Income counted so far this month (Cash flow's number). */
  monthCents: number;
  monthLabel: string;
};

export type MortgagesPanel = {
  type: 'mortgages';
  href: string;
  rows: { name: string; balanceCents: number; ratePercent: number; paymentCents: number; nextPayment: string; payoff: string | null }[];
};

export type ConnectionsPanel = {
  type: 'connections';
  href: string;
  rows: { name: string; ok: boolean; status: string; updated: string | null }[];
};

export type ForecastPanel = {
  type: 'forecast';
  href: string;
  incomeCents: number;
  spendingCents: number;
  savedCents: number;
  months: number;
  netWorthCents: number;
};

export type Panel =
  | InvestmentsPanel
  | CashFlowPanel
  | WeekPanel
  | UpcomingPanel
  | NetWorthPanel
  | TransactionsPanel
  | IncomePanel
  | MortgagesPanel
  | ConnectionsPanel
  | ForecastPanel;

export type PanelType = Panel['type'];

/** The page each panel opens, for its "Open …" link. */
export const PANEL_PAGE: Record<PanelType, string> = {
  investments: 'Investments',
  cashflow: 'Cash flow',
  week: 'Transactions',
  upcoming: 'Upcoming',
  networth: 'Accounts',
  transactions: 'Transactions',
  income: 'Income',
  mortgages: 'Mortgages',
  connections: 'Accounts',
  forecast: 'Forecast',
};

/** Up to `max` evenly spaced points, always keeping the first and the last. */
export function thin<T>(points: T[], max = 40): T[] {
  if (points.length <= max) return points;
  const out: T[] = [];
  for (let i = 0; i < max; i++) out.push(points[Math.round((i * (points.length - 1)) / (max - 1))]!);
  return out;
}
