import type { AccountType } from '@/db/schema';

/**
 * Filling gaps from another finance app's transaction export (Date, Merchant, Category, Account,
 * Original Statement, Notes, Amount, Tags, …, Id). This is a reconciliation tool, not a bank
 * import: it adds only what Tally doesn't already have, such as cards Plaid can't connect (Amex)
 * or dates older than Plaid's history.
 */

/** RFC 4180 CSV: quoted fields may hold commas, doubled quotes and line breaks. */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  const src = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  for (let i = 0; i < src.length; i += 1) {
    const ch = src[i]!;
    if (quoted) {
      if (ch === '"') {
        if (src[i + 1] === '"') {
          field += '"';
          i += 1;
        } else quoted = false;
      } else field += ch;
    } else if (ch === '"' && field === '') quoted = true;
    else if (ch === ',') {
      row.push(field);
      field = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && src[i + 1] === '\n') i += 1;
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else field += ch;
  }
  if (field !== '' || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return rows.filter((r) => r.some((f) => f.trim() !== ''));
}

export type ReportRow = {
  importId: string;
  date: string;
  merchant: string;
  category: string;
  account: string;
  statement: string;
  notes: string;
  tags: string;
  amountCents: number;
  pending: boolean;
};

const REQUIRED = ['Date', 'Merchant', 'Category', 'Account', 'Amount', 'Id'] as const;

/** The export's rows. Throws when a required column is missing; skips rows it can't read. */
export function readReport(text: string): { rows: ReportRow[]; unreadable: number } {
  const [header, ...body] = parseCsv(text);
  if (!header) throw new Error('The file is empty.');
  const col = new Map(header.map((h, i) => [h.trim(), i]));
  const missing = REQUIRED.filter((k) => !col.has(k));
  if (missing.length) throw new Error(`This doesn't look like a transactions export: no ${missing.join(', ')} column.`);
  const get = (r: string[], k: string) => (col.has(k) ? (r[col.get(k)!] ?? '').trim() : '');
  const rows: ReportRow[] = [];
  let unreadable = 0;
  for (const r of body) {
    const date = get(r, 'Date');
    const amount = Number(get(r, 'Amount').replace(/[$,\s]/g, ''));
    const importId = get(r, 'Id');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(amount) || !importId) {
      unreadable += 1;
      continue;
    }
    rows.push({
      importId,
      date,
      merchant: get(r, 'Merchant'),
      category: get(r, 'Category'),
      account: get(r, 'Account'),
      statement: get(r, 'Original Statement'),
      notes: get(r, 'Notes'),
      tags: get(r, 'Tags'),
      amountCents: Math.round(amount * 100),
      pending: get(r, 'Pending').toLowerCase() === 'true',
    });
  }
  return { rows, unreadable };
}

/** "Platinum Card® (...1002)" → "1002"; "JANE DOE (...400000******1234)" → "1234"; "(....496)" → "496". */
export function maskOf(account: string): string | null {
  const m = /\(([^()]*)\)\s*$/.exec(account);
  const digits = m ? /(\d+)\D*$/.exec(m[1]!)?.[1] : undefined;
  return digits && digits.length >= 3 ? digits.slice(-4) : null;
}

/** The account's name without the number: "Platinum Card®". */
export const accountNameOf = (account: string) => account.replace(/\s*\([^()]*\)\s*$/, '').trim() || account;

/** The name for a new manual account: the export's, except a card listed under its holder's name. */
export const newAccountName = (account: string) => (/\(\.\.\.511786/.test(account) ? 'Target Circle Card' : accountNameOf(account));

/** Two masks name the same account when one ends with the other (banks show 3 or 4 digits). */
export const sameMask = (a: string | null, b: string | null) =>
  Boolean(a && b && a.length >= 3 && b.length >= 3 && (a.endsWith(b) || b.endsWith(a)));

export function accountTypeGuess(account: string): AccountType {
  if (/saving/i.test(account)) return 'savings';
  if (/checking/i.test(account)) return 'checking';
  if (/card|visa|mastercard|credit|\*{3,}/i.test(account)) return 'credit_card';
  return 'other';
}

/** Cards Plaid can't connect, by name in the export. */
export function institutionGuess(account: string): string | null {
  if (/platinum|gold card|hilton|delta|blue cash|amex|rewards checking/i.test(account)) return 'American Express';
  if (/amazon store/i.test(account)) return 'Synchrony';
  if (/\(\.\.\.511786/.test(account)) return 'Target Circle Card';
  return null;
}

/**
 * The export's categories → Tally's starter category names. null: no Tally equivalent, so the
 * transaction is left in Review (it still counts as income or spending by its sign).
 */
export const CATEGORY_MAP: Record<string, string | null> = {
  Paychecks: 'Paycheck',
  Interest: 'Interest & dividends',
  'Other Income': 'Refunds & other income',
  Transfer: 'Transfer',
  'Credit Card Payment': 'Credit card payment',
  Housing: 'Mortgage & rent',
  Groceries: 'Groceries',
  'Dining Out': 'Restaurants',
  Subscriptions: 'Subscriptions',
  Entertainment: 'Entertainment',
  Shopping: 'Shopping',
  Clothing: 'Shopping',
  Transportation: 'Gas & car',
  Utilities: 'Utilities',
  Phone: 'Phone & internet',
  'Child Care': 'Kids & education',
  Travel: 'Travel',
  Insurance: 'Insurance',
  'Tax IRS': 'Taxes',
  'Debt Payments': null,
  Other: null,
  Miscellaneous: null,
  Uncategorized: null,
};

/**
 * The Tally category name for a row, or null to leave it for Review. A "Credit Card Payment" that
 * takes money off a card is a purchase the other app filed oddly, so it's left for you to file.
 */
export function categoryNameFor(row: Pick<ReportRow, 'category' | 'amountCents'>, accountType: AccountType): string | null {
  const name = CATEGORY_MAP[row.category];
  if (name === undefined) return null;
  if (row.category === 'Credit Card Payment' && accountType === 'credit_card' && row.amountCents < 0) return null;
  return name;
}

/** Export categories with no Tally category (left in Review), with how many rows each. */
export function unmappedCategories(rows: Pick<ReportRow, 'category'>[]): { category: string; count: number }[] {
  const counts = new Map<string, number>();
  for (const r of rows) if (!CATEGORY_MAP[r.category]) counts.set(r.category || '(blank)', (counts.get(r.category || '(blank)') ?? 0) + 1);
  return [...counts.entries()].map(([category, count]) => ({ category, count })).sort((a, b) => b.count - a.count);
}

const DAY = 86_400_000;
const dayNumber = (iso: string) => Math.round(Date.parse(`${iso}T00:00:00Z`) / DAY);
/** A transaction already in Tally this many days either side, for exactly the same amount, is the same one. */
export const MATCH_DAYS = 2;

export type ExistingTxn = { id: number; date: string; amountCents: number };

/**
 * Splits one account's export rows into those Tally already has (same amount, within two days;
 * each Tally transaction can match only one row) and those it's missing. Closest dates match first.
 */
export function matchRows<R extends Pick<ReportRow, 'date' | 'amountCents'>>(
  rows: R[],
  existing: ExistingTxn[],
): { matched: { row: R; id: number }[]; missing: R[] } {
  const byAmount = new Map<number, ExistingTxn[]>();
  for (const t of existing) byAmount.set(t.amountCents, [...(byAmount.get(t.amountCents) ?? []), t]);
  const used = new Set<number>();
  const matched: { row: R; id: number }[] = [];
  const missing: R[] = [];
  // Rows sorted by date so earlier rows claim earlier transactions.
  for (const row of [...rows].sort((a, b) => a.date.localeCompare(b.date))) {
    const day = dayNumber(row.date);
    let best: ExistingTxn | null = null;
    for (const t of byAmount.get(row.amountCents) ?? []) {
      if (used.has(t.id)) continue;
      const gap = Math.abs(dayNumber(t.date) - day);
      if (gap > MATCH_DAYS) continue;
      if (!best || gap < Math.abs(dayNumber(best.date) - day)) best = t;
    }
    if (best) {
      used.add(best.id);
      matched.push({ row, id: best.id });
    } else missing.push(row);
  }
  return { matched, missing };
}

/** The notes to keep on a filled-in transaction: the export's notes and tags. */
export function notesFor(row: Pick<ReportRow, 'notes' | 'tags'>): string | null {
  const parts = [row.notes, row.tags ? `Tags: ${row.tags}` : ''].filter(Boolean);
  return parts.length ? parts.join('\n') : null;
}
