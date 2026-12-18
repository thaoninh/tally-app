/**
 * "Export your data" (Settings): every transaction as a CSV for a spreadsheet, and one JSON backup of
 * the household's own data. Pure builders, so what goes in the files is tested.
 *
 * Only fields named here are copied. Rows are never spread into the output, so a secret column
 * (Plaid access tokens, sync cursors, the encrypted app settings) can't slip in when a table grows.
 */

export type ExportAccount = {
  id: number;
  name: string;
  nickname: string | null;
  officialName: string | null;
  mask: string | null;
  type: string;
  subtype: string | null;
  institutionName: string | null;
  balanceCents: number;
  availableCents: number | null;
  limitCents: number | null;
  hidden: boolean;
  /** Whether it comes from a bank connection (true) or was added by hand. */
  connected: boolean;
};

export type ExportCategory = { id: number; name: string; kind: string; area: string; emoji: string; parentId: number | null };

export type ExportTransaction = {
  id: number;
  accountId: number;
  date: string;
  amountCents: number;
  name: string;
  merchant: string | null;
  categoryId: number | null;
  notes: string | null;
  pending: boolean;
  excluded: boolean;
  recurring: boolean;
  fixedCost: boolean;
  source: string;
};

export type ExportRule = { id: number; match: string; accountId: number | null; categoryId: number };

export type ExportIncomeSource = {
  id: number;
  name: string;
  amountCents: number;
  frequency: string;
  startDate: string;
  endDate: string | null;
  categoryId: number | null;
  enabled: boolean;
};

export type ExportMortgage = {
  accountId: number;
  lender: string | null;
  ratePercent: number;
  paymentCents: number;
  escrowCents: number;
  paymentDay: number;
  statementBalanceCents: number;
  statementDate: string;
  propertyId: number | null;
  homeAccountId: number | null;
};

export type ExportData = {
  accounts: ExportAccount[];
  categories: ExportCategory[];
  rules: ExportRule[];
  incomeSources: ExportIncomeSource[];
  transactions: ExportTransaction[];
  mortgages: ExportMortgage[];
  forecastPlan: unknown;
};

/** Integer cents → "1234.56" / "-0.05", without floating-point math. */
export function centsToDollars(cents: number): string {
  const whole = Math.trunc(cents);
  const sign = whole < 0 ? '-' : '';
  const abs = Math.abs(whole);
  return `${sign}${Math.floor(abs / 100)}.${String(abs % 100).padStart(2, '0')}`;
}

/**
 * One CSV cell. Text is quoted when it holds a comma, quote or line break, and text starting with
 * = + - @ gets a leading apostrophe so a spreadsheet shows it instead of running it as a formula.
 * Numbers, and amounts passed as `{ number: '-42.50' }`, are written as they are.
 */
export function csvCell(value: string | number | boolean | null | undefined | { number: string }): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'number') return String(value);
  if (typeof value === 'object') return value.number;
  if (typeof value === 'boolean') return value ? 'yes' : 'no';
  let text = value;
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return /[",\r\n]/.test(text) || text !== text.trim() ? `"${text.replace(/"/g, '""')}"` : text;
}

const csvLine = (cells: Parameters<typeof csvCell>[0][]) => cells.map(csvCell).join(',');

/** "Freedom (Chase ••1234)": the name shown in Tally, with the bank and last four digits when known. */
export function exportAccountName(a: Pick<ExportAccount, 'name' | 'nickname' | 'institutionName' | 'mask'>): string {
  const label = a.nickname?.trim() || a.name;
  const extra = [a.institutionName?.trim(), a.mask ? `••${a.mask.slice(-4)}` : null].filter(Boolean).join(' ');
  return extra ? `${label} (${extra})` : label;
}

export const SOURCE_LABELS: Record<string, string> = {
  plaid: 'Bank',
  report: 'From report',
  statement: 'From statement',
  manual: 'Added by hand',
};

function categoryNames(categories: ExportCategory[]) {
  const byId = new Map(categories.map((c) => [c.id, c]));
  return (id: number | null) => {
    if (id === null) return '';
    const c = byId.get(id);
    if (!c) return '';
    const parent = c.parentId === null ? undefined : byId.get(c.parentId);
    return parent ? `${parent.name} · ${c.name}` : c.name;
  };
}

/** Every transaction, newest first: date, account, description, merchant, category, amount in dollars, pending, source, notes. */
export function transactionsCsv(data: Pick<ExportData, 'accounts' | 'categories' | 'transactions'>): string {
  const accounts = new Map(data.accounts.map((a) => [a.id, exportAccountName(a)]));
  const category = categoryNames(data.categories);
  const rows = [...data.transactions].sort((a, b) => (a.date === b.date ? b.id - a.id : a.date < b.date ? 1 : -1));
  const lines = [
    csvLine(['Date', 'Account', 'Description', 'Merchant', 'Category', 'Amount', 'Pending', 'Source', 'Left out of totals', 'Notes']),
    ...rows.map((t) =>
      csvLine([
        t.date,
        accounts.get(t.accountId) ?? '',
        t.name,
        t.merchant,
        category(t.categoryId),
        // Written as text from integer cents so 0.1 + 0.2 never shows up; still a number in a spreadsheet.
        { number: centsToDollars(t.amountCents) },
        t.pending,
        SOURCE_LABELS[t.source] ?? t.source,
        t.excluded,
        t.notes,
      ]),
    ),
  ];
  // Excel needs the byte-order mark to read the file as UTF-8 (emoji, accents).
  return `\uFEFF${lines.join('\r\n')}\r\n`;
}

const pickAccount = (a: ExportAccount): ExportAccount => ({
  id: a.id,
  name: a.name,
  nickname: a.nickname,
  officialName: a.officialName,
  mask: a.mask,
  type: a.type,
  subtype: a.subtype,
  institutionName: a.institutionName,
  balanceCents: a.balanceCents,
  availableCents: a.availableCents,
  limitCents: a.limitCents,
  hidden: a.hidden,
  connected: a.connected,
});
const pickCategory = (c: ExportCategory): ExportCategory => ({ id: c.id, name: c.name, kind: c.kind, area: c.area, emoji: c.emoji, parentId: c.parentId });
const pickRule = (r: ExportRule): ExportRule => ({ id: r.id, match: r.match, accountId: r.accountId, categoryId: r.categoryId });
const pickIncome = (s: ExportIncomeSource): ExportIncomeSource => ({
  id: s.id,
  name: s.name,
  amountCents: s.amountCents,
  frequency: s.frequency,
  startDate: s.startDate,
  endDate: s.endDate,
  categoryId: s.categoryId,
  enabled: s.enabled,
});
const pickTransaction = (t: ExportTransaction): ExportTransaction => ({
  id: t.id,
  accountId: t.accountId,
  date: t.date,
  amountCents: t.amountCents,
  name: t.name,
  merchant: t.merchant,
  categoryId: t.categoryId,
  notes: t.notes,
  pending: t.pending,
  excluded: t.excluded,
  recurring: t.recurring,
  fixedCost: t.fixedCost,
  source: t.source,
});
const pickMortgage = (m: ExportMortgage): ExportMortgage => ({
  accountId: m.accountId,
  lender: m.lender,
  ratePercent: m.ratePercent,
  paymentCents: m.paymentCents,
  escrowCents: m.escrowCents,
  paymentDay: m.paymentDay,
  statementBalanceCents: m.statementBalanceCents,
  statementDate: m.statementDate,
  propertyId: m.propertyId,
  homeAccountId: m.homeAccountId,
});

/** The JSON backup: the household's own data, ids kept so rows can be matched up. No bank links or keys. */
export function backupJson(data: ExportData, meta: { appName: string; exportedAt: string }): string {
  const transactions = data.transactions.map(pickTransaction);
  return JSON.stringify(
    {
      app: meta.appName,
      exportedAt: meta.exportedAt,
      format: 1,
      notes: [
        'Amounts are integer cents: 10050 is $100.50. Negative is money out; card and loan balances are negative.',
        'manualEntries repeats the transactions you added by hand (also in transactions), for convenience.',
        'Bank connections and their keys are not included; reconnect banks in a new copy.',
      ],
      accounts: data.accounts.map(pickAccount),
      categories: data.categories.map(pickCategory),
      rules: data.rules.map(pickRule),
      incomeSources: data.incomeSources.map(pickIncome),
      mortgages: data.mortgages.map(pickMortgage),
      forecastPlan: data.forecastPlan,
      transactions,
      manualEntries: transactions.filter((t) => t.source === 'manual'),
    },
    null,
    2,
  );
}

/** "tally-transactions-2026-12-17.csv"; the app's name made safe for a file name. */
export function exportFileName(appName: string, what: string, today: string, extension: string): string {
  const base = appName.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'tally';
  return `${base}-${what}-${today}.${extension}`;
}
