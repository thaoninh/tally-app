import { and, eq, inArray, isNull, sql } from 'drizzle-orm';
import type { Db } from '@/db';
import { accountLabel, accounts, balanceHistory, merchantFlags, rules, statementImports, transactions, type AccountType, MANUAL_ACCOUNT_TYPES, type ManualAccountType } from '@/db/schema';
import { todayIso } from '@/lib/format';
import { matchRows } from '@/lib/report-import';
import { linesFromItems, readPdfLines, readStatement, signed, type Statement, type StatementRow } from '@/lib/statement-import';
import { matchFlags, matchRule } from './categorize';

/**
 * Importing a statement file into an account Plaid can't connect (Amex, Amazon Store Card…).
 * Rows already loaded (same key) or already in Tally another way (same amount within two days,
 * for example "From report" rows) are left out, so overlapping statements can be loaded freely.
 */

export type StatementOptions = {
  /** Override the guess of which way the file writes charges (CSV and PDF; OFX is always signed). */
  chargesPositive?: boolean;
  /** What's owed or held now, typed by you (positive). Sets the account's balance. */
  balanceCents?: number | null;
};

export type StatementPlan = {
  accountId: number;
  accountName: string;
  format: Statement['format'];
  rows: number;
  unreadable: number;
  from: string | null;
  to: string | null;
  chargesPositive: boolean;
  alreadyLoaded: number;
  /** Already in Tally another way: same amount within two days. */
  matched: number;
  add: number;
  chargesCents: number;
  creditsCents: number;
  /** Balance stated in the file (OFX), signed the Tally way. */
  fileBalanceCents: number | null;
  examples: { date: string; description: string; amountCents: number }[];
};

const DAY = 86_400_000;
const shift = (iso: string, days: number) => new Date(Date.parse(`${iso}T00:00:00Z`) + days * DAY).toISOString().slice(0, 10);

/** Accounts a statement can go into: added by hand, not Plaid-connected, and not a mortgage or home. */
export async function statementAccounts(db: Db) {
  const rows = (await db.execute(sql`
    select a.id, coalesce(a.nickname, a.name) as name, a.mask, a.type, a.institution_name as "institutionName", a.balance_cents as "balanceCents",
      (select count(*)::int from transactions t where t.account_id = a.id and t.source = 'statement') as "fromStatements",
      (select to_char(max(t.date), 'YYYY-MM-DD') from transactions t where t.account_id = a.id) as "lastDate"
    from accounts a
    where a.plaid_item_id is null and a.plaid_account_id is null
      and a.type not in ('investment', 'retirement', 'real_estate')
      and not exists (select 1 from loan_details l where l.account_id = a.id or l.home_account_id = a.id)
      and not exists (select 1 from home_details h where h.account_id = a.id)
    order by a.institution_name nulls last, a.name`)) as unknown as {
    rows: { id: number; name: string; mask: string | null; type: AccountType; institutionName: string | null; balanceCents: string | number; fromStatements: number; lastDate: string | null }[];
  };
  return rows.rows.map((r) => ({ ...r, balanceCents: Number(r.balanceCents) }));
}
export type StatementAccount = Awaited<ReturnType<typeof statementAccounts>>[number];

async function manualAccount(db: Db, accountId: number) {
  const ok = (await statementAccounts(db)).find((a) => a.id === accountId);
  if (!ok) throw new Error('Statements can only be imported into accounts that are not connected through Plaid.');
  return ok;
}

const importIdOf = (accountId: number, row: StatementRow) => `stmt:${accountId}:${row.key}`;

async function prepare(db: Db, accountId: number, statement: Statement, options: StatementOptions) {
  const account = await manualAccount(db, accountId);
  const chargesPositive = statement.format === 'ofx' ? false : (options.chargesPositive ?? statement.chargesPositive);
  const rows = statement.rows.map((r) => ({ ...r, importId: importIdOf(accountId, r), amountCents: signed(r, chargesPositive) }));
  const ids = rows.map((r) => r.importId);
  const loaded = new Set<string>();
  for (let i = 0; i < ids.length; i += 500) {
    const chunk = ids.slice(i, i + 500);
    for (const r of await db.select({ id: transactions.importId }).from(transactions).where(inArray(transactions.importId, chunk))) loaded.add(r.id!);
  }
  const fresh = rows.filter((r) => !loaded.has(r.importId));
  let matched = 0;
  let add = fresh;
  if (fresh.length) {
    const dates = fresh.map((r) => r.date).sort();
    // Compare only with transactions this file didn't add: the same purchase twice in a row stays two purchases.
    const have = (
      await db
        .select({ id: transactions.id, date: transactions.date, amountCents: transactions.amountCents, importId: transactions.importId })
        .from(transactions)
        .where(and(eq(transactions.accountId, accountId), sql`${transactions.date} between ${shift(dates[0]!, -3)} and ${shift(dates.at(-1)!, 3)}`))
    ).filter((t) => !t.importId || !loaded.has(t.importId));
    const result = matchRows(fresh, have);
    matched = result.matched.length;
    add = result.missing.sort((a, b) => a.date.localeCompare(b.date));
  }
  const dates = rows.map((r) => r.date).sort();
  const plan: StatementPlan = {
    accountId,
    accountName: account.name,
    format: statement.format,
    rows: rows.length,
    unreadable: statement.unreadable,
    from: dates[0] ?? null,
    to: dates.at(-1) ?? null,
    chargesPositive,
    alreadyLoaded: rows.length - fresh.length,
    matched,
    add: add.length,
    chargesCents: add.filter((r) => r.amountCents < 0).reduce((s, r) => s - r.amountCents, 0),
    creditsCents: add.filter((r) => r.amountCents > 0).reduce((s, r) => s + r.amountCents, 0),
    fileBalanceCents: statement.balanceCents,
    examples: add.slice(-3).map((r) => ({ date: r.date, description: r.description, amountCents: r.amountCents })),
  };
  return { plan, add, account, statement };
}

/** What importing the statement would do, without changing anything. */
export async function planStatementImport(db: Db, accountId: number, statement: Statement, options: StatementOptions = {}) {
  return (await prepare(db, accountId, statement, options)).plan;
}

/** Adds the statement's new rows (marked "From statement") and, if given or in the file, the balance. */
export async function applyStatementImport(
  db: Db,
  accountId: number,
  statement: Statement,
  options: StatementOptions & { fileName?: string; userId?: string | null } = {},
) {
  const { plan, add, account } = await prepare(db, accountId, statement, options);
  const ruleRows = await db.select().from(rules);
  const flagRules = await db.select().from(merchantFlags);
  let inserted = 0;
  const owes = account.type === 'credit_card' || account.type === 'loan';
  const typed = options.balanceCents ?? null;
  const balance = typed !== null ? (owes ? -Math.abs(typed) : typed) : statement.balanceCents;
  await db.transaction(async (tx) => {
    const values = add.map((r) => {
      const rule = matchRule(ruleRows, r.description, accountId);
      return {
        accountId,
        date: r.date,
        amountCents: r.amountCents,
        name: r.description,
        plaidCategory: r.category || null,
        categoryId: rule?.categoryId ?? null,
        categorizedBy: rule ? ('rule' as const) : null,
        source: 'statement' as const,
        importId: r.importId,
        ...matchFlags(flagRules, r.description),
      };
    });
    for (let i = 0; i < values.length; i += 400) {
      const done = await tx
        .insert(transactions)
        .values(values.slice(i, i + 400))
        .onConflictDoNothing({ target: transactions.importId })
        .returning({ id: transactions.id });
      inserted += done.length;
    }
    if (balance !== null) {
      const today = todayIso();
      await tx.update(accounts).set({ balanceCents: balance, balanceUpdatedAt: new Date() }).where(eq(accounts.id, accountId));
      await tx
        .insert(balanceHistory)
        .values({ accountId, date: today, balanceCents: balance })
        .onConflictDoUpdate({ target: [balanceHistory.accountId, balanceHistory.date], set: { balanceCents: balance } });
    }
    // What was read from the file, kept for reference (the file itself never is).
    await tx.insert(statementImports).values({
      accountId,
      fileName: options.fileName?.slice(0, 200) || 'statement',
      format: statement.format,
      periodFrom: plan.from,
      periodTo: plan.to,
      data: { ...statement, chargesPositive: plan.chargesPositive },
      added: inserted,
      userId: options.userId ?? null,
    });
  });
  return { plan, inserted, balanceCents: balance };
}

/** Removes every transaction a statement added to this account. */
export async function undoStatementImport(db: Db, accountId: number) {
  await manualAccount(db, accountId);
  const removed = await db
    .delete(transactions)
    .where(and(eq(transactions.accountId, accountId), eq(transactions.source, 'statement')))
    .returning({ id: transactions.id });
  await db.delete(statementImports).where(eq(statementImports.accountId, accountId));
  return removed.length;
}

export type NewAccountInput = { name: string; institutionName: string | null; mask: string | null; type: ManualAccountType };

/** A card or account Plaid can't connect, to import statements into. */
export async function addManualAccount(db: Db, input: NewAccountInput) {
  const name = input.name.trim();
  if (!name) throw new Error('Give the account a name');
  const mask = input.mask?.replace(/\D/g, '').slice(-4) || null;
  const [dupe] = await db
    .select({ id: accounts.id })
    .from(accounts)
    .where(and(isNull(accounts.plaidAccountId), sql`lower(${accountLabel}) = ${name.toLowerCase()}`, mask ? eq(accounts.mask, mask) : isNull(accounts.mask)));
  if (dupe) throw new Error('That account is already in Tally.');
  const [row] = await db
    .insert(accounts)
    .values({ name, institutionName: input.institutionName?.trim() || null, mask, type: input.type, balanceCents: 0 })
    .returning({ id: accounts.id });
  return row!.id;
}
export { MANUAL_ACCOUNT_TYPES };

/** The statements imported into an account, newest first (without the rows). */
export async function listStatementImports(db: Db) {
  return db
    .select({
      id: statementImports.id,
      accountId: statementImports.accountId,
      fileName: statementImports.fileName,
      format: statementImports.format,
      periodFrom: statementImports.periodFrom,
      periodTo: statementImports.periodTo,
      added: statementImports.added,
      createdAt: statementImports.createdAt,
    })
    .from(statementImports)
    .orderBy(sql`${statementImports.createdAt} desc`);
}

/** One saved import, with what was read from the file. */
export async function statementImportById(db: Db, id: number) {
  const [row] = await db.select().from(statementImports).where(eq(statementImports.id, id));
  return row ?? null;
}

export const MAX_STATEMENT_BYTES = 3_500_000;

/**
 * Reads a statement file once, in memory, and returns what's in it. Nothing is stored here: the
 * caller keeps only this result, so the PDF (or CSV) itself is dropped when the request ends.
 */
export async function extractStatement(name: string, bytes: Uint8Array, today = todayIso()): Promise<Statement> {
  if (bytes.byteLength === 0) throw new Error('The file is empty.');
  if (bytes.byteLength > MAX_STATEMENT_BYTES) throw new Error('That file is too large (3.5 MB at most).');
  const isPdf = /\.pdf$/i.test(name) || (bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 && bytes[3] === 0x46);
  if (!isPdf) return readStatement(new TextDecoder().decode(bytes));
  const { getDocumentProxy } = await import('unpdf');
  let pdf: Awaited<ReturnType<typeof getDocumentProxy>>;
  try {
    pdf = await getDocumentProxy(new Uint8Array(bytes));
  } catch (error) {
    if (error instanceof Error && /password/i.test(error.message)) throw new Error('This PDF is password-protected. Download it again without a password.');
    throw new Error("This PDF couldn't be read.");
  }
  try {
    const lines: string[] = [];
    for (let p = 1; p <= pdf.numPages; p += 1) {
      const page = await pdf.getPage(p);
      const content = await page.getTextContent();
      const items = content.items.flatMap((it) =>
        'str' in it ? [{ str: it.str, x: it.transform[4] as number, y: it.transform[5] as number }] : [],
      );
      lines.push(...linesFromItems(items));
    }
    return readPdfLines(lines, today);
  } finally {
    await pdf.cleanup();
  }
}
