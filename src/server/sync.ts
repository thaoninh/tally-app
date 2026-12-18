import { and, eq, inArray, notInArray, sql } from 'drizzle-orm';
import type { Db } from '@/db';
import {
  accounts,
  balanceHistory,
  categories,
  holdings,
  merchantFlags,
  plaidItems,
  rules,
  securities,
  transactions,
  type AccountType,
} from '@/db/schema';
import { todayIso } from '@/lib/format';
import { costToSave } from '@/lib/holding-override';
import { betterSecurityName } from '@/lib/securities';
import { accountTypeOf, guessCategory, matchFlags, owes, type FlagRule } from './categorize';
import { decrypt, encrypt } from './crypto';
import { recordEvent } from './events';
import { dropStaleOverrides } from './holding-overrides';
import {
  PlaidFailure,
  type ConnectionKind,
  type PlaidAccount,
  type PlaidPort,
  type PlaidTransaction,
} from './plaid';

const toCents = (amount: number): number => Math.round(amount * 100);
const usd = (code: string | null | undefined) => !code || code === 'USD';

/** A transaction this refresh added, for alerts. */
export type NewTransaction = {
  id: number;
  accountId: number;
  date: string;
  amountCents: number;
  name: string;
  merchant: string | null;
  categoryId: number | null;
};

export type SyncResult = {
  itemId: number;
  institution: string;
  ok: boolean;
  /**
   * True when the bank has just started wanting you to sign in again. Only the refresh that finds
   * the problem sets it, not every later refresh while it lasts, so you're told once (bug #28).
   */
  needsLogin?: boolean;
  newTransactions?: NewTransaction[];
  added: number;
  updated: number;
  removed: number;
  holdings: number;
  message: string | null;
};

type Options = { today?: string; now?: Date };

/** Saves or updates the accounts Plaid reports, with today's balances. Returns ids by Plaid id. */
async function saveAccounts(
  db: Db,
  itemDbId: number,
  institution: string,
  list: PlaidAccount[],
  { today = todayIso(), now = new Date() }: Options,
): Promise<Map<string, { id: number; type: AccountType }>> {
  const ids = new Map<string, { id: number; type: AccountType }>();
  for (const account of list) {
    const type = accountTypeOf(account.type, account.subtype);
    const { current, available, limit, iso_currency_code } = account.balances;
    const raw = current ?? (owes(type) ? null : available);
    const balance =
      raw === null || !usd(iso_currency_code) ? null : owes(type) ? -toCents(raw) : toCents(raw);
    const fields = {
      plaidItemId: itemDbId,
      officialName: account.official_name,
      mask: account.mask,
      subtype: account.subtype,
      institutionName: institution,
      availableCents: available === null ? null : toCents(available),
      limitCents: limit === null ? null : toCents(limit),
      ...(balance === null ? {} : { balanceCents: balance, balanceUpdatedAt: now }),
    };
    const [row] = await db
      .insert(accounts)
      .values({
        plaidAccountId: account.account_id,
        name: account.name,
        type,
        ...fields,
      })
      .onConflictDoUpdate({ target: accounts.plaidAccountId, set: fields })
      .returning({ id: accounts.id, type: accounts.type });
    if (!row) continue;
    ids.set(account.account_id, row);
    if (balance !== null) {
      await db
        .insert(balanceHistory)
        .values({ accountId: row.id, date: today, balanceCents: balance })
        .onConflictDoUpdate({
          target: [balanceHistory.accountId, balanceHistory.date],
          set: { balanceCents: balance },
        });
    }
  }
  return ids;
}

/**
 * Connects a bank or brokerage after Plaid Link finishes: exchanges the one-time token, stores the
 * encrypted access token, creates the accounts and pulls their data right away.
 */
export async function connectItem(
  db: Db,
  plaid: PlaidPort,
  publicToken: string,
  kind: ConnectionKind,
  options: Options = {},
): Promise<SyncResult> {
  const { accessToken, itemId } = await plaid.exchange(publicToken);
  // Save the connection before anything else, so a later failure never loses Plaid's access.
  const [row] = await db
    .insert(plaidItems)
    .values({ itemId, accessToken: encrypt(accessToken), institutionName: 'Bank', kind })
    .onConflictDoUpdate({
      target: plaidItems.itemId,
      set: { accessToken: encrypt(accessToken), status: 'ok', error: null },
    })
    .returning();
  if (!row) throw new Error('Could not save the connection');
  try {
    const { institutionId } = await plaid.getAccounts(accessToken);
    const institution = institutionId ? await plaid.institutionName(institutionId) : null;
    await db
      .update(plaidItems)
      .set({ institutionId, ...(institution ? { institutionName: institution } : {}) })
      .where(eq(plaidItems.id, row.id));
  } catch (error) {
    console.error('Could not read the institution name', error);
  }
  return syncItem(db, plaid, row.id, options);
}

type Context = {
  accountIds: Map<string, { id: number; type: AccountType }>;
  rules: { id: number; match: string; accountId: number | null; categoryId: number }[];
  flagRules: FlagRule[];
  categoryIdByName: Map<string, number>;
};

function describe(transaction: PlaidTransaction) {
  return {
    date: transaction.date,
    amountCents: -toCents(transaction.amount),
    name: transaction.name.trim(),
    merchant: transaction.merchant_name?.trim() || null,
    pending: transaction.pending,
    plaidCategory: transaction.personal_finance_category?.detailed ?? null,
  };
}

/**
 * Applies one /transactions/sync result. A posted transaction that replaces a pending one takes
 * over the pending row, so the category and notes you gave it stay. Changes from the bank only
 * update the date, amount, description and pending flag, never your category or notes.
 */
async function applyTransactions(
  db: Db,
  added: PlaidTransaction[],
  modified: PlaidTransaction[],
  removedIds: string[],
  context: Context,
): Promise<{ added: number; updated: number; removed: number; newRows: NewTransaction[] }> {
  const incoming = [...added, ...modified].filter(
    (t) => context.accountIds.has(t.account_id) && usd(t.iso_currency_code),
  );
  // Look up which of these the database already has, in a few queries instead of one per row.
  const lookFor = [
    ...new Set(
      incoming.flatMap((t) => [t.transaction_id, t.pending_transaction_id ?? '']).filter(Boolean),
    ),
  ];
  const known = new Map<string, number>();
  for (let i = 0; i < lookFor.length; i += 500) {
    const rows = await db
      .select({ id: transactions.id, plaidId: transactions.plaidTransactionId })
      .from(transactions)
      .where(inArray(transactions.plaidTransactionId, lookFor.slice(i, i + 500)));
    for (const r of rows) if (r.plaidId) known.set(r.plaidId, r.id);
  }

  let updated = 0;
  const fresh: (typeof transactions.$inferInsert)[] = [];
  const queued = new Set<string>();
  for (const transaction of incoming) {
    const target = context.accountIds.get(transaction.account_id)!;
    const fields = describe(transaction);
    const existingId =
      known.get(transaction.transaction_id) ??
      (transaction.pending_transaction_id ? known.get(transaction.pending_transaction_id) : undefined);
    if (existingId !== undefined) {
      await db
        .update(transactions)
        .set({
          plaidTransactionId: transaction.transaction_id,
          date: fields.date,
          amountCents: fields.amountCents,
          name: fields.name,
          pending: fields.pending,
          plaidCategory: fields.plaidCategory,
          ...(fields.merchant ? { merchant: fields.merchant } : {}),
        })
        .where(eq(transactions.id, existingId));
      known.set(transaction.transaction_id, existingId);
      updated += 1;
      continue;
    }
    if (queued.has(transaction.transaction_id)) continue;
    queued.add(transaction.transaction_id);
    const guess = guessCategory({
      text: `${fields.merchant ?? ''} ${fields.name}`,
      amountCents: fields.amountCents,
      accountId: target.id,
      accountType: target.type,
      plaidDetailed: fields.plaidCategory,
      rules: context.rules,
      categoryIdByName: context.categoryIdByName,
    });
    fresh.push({
      accountId: target.id,
      plaidTransactionId: transaction.transaction_id,
      ...fields,
      categoryId: guess.categoryId,
      categorizedBy: guess.by,
      ...matchFlags(context.flagRules, `${fields.merchant ?? ''} ${fields.name}`),
    });
  }

  const newRows: NewTransaction[] = [];
  for (let i = 0; i < fresh.length; i += 500) {
    const inserted = await db
      .insert(transactions)
      .values(fresh.slice(i, i + 500))
      .onConflictDoNothing()
      .returning({
        id: transactions.id,
        accountId: transactions.accountId,
        date: transactions.date,
        amountCents: transactions.amountCents,
        name: transactions.name,
        merchant: transactions.merchant,
        categoryId: transactions.categoryId,
      });
    newRows.push(...inserted);
  }
  const addedCount = newRows.length;

  let removed = 0;
  for (let i = 0; i < removedIds.length; i += 500) {
    removed += (
      await db
        .delete(transactions)
        .where(inArray(transactions.plaidTransactionId, removedIds.slice(i, i + 500)))
        .returning({ id: transactions.id })
    ).length;
  }
  return { added: addedCount, updated, removed, newRows };
}

async function loadContext(db: Db, accountIds: Context['accountIds']): Promise<Context> {
  const ruleRows = await db.select().from(rules);
  const flagRules = await db.select().from(merchantFlags);
  // Only top-level categories: a property's "Utilities" must not catch every utility bill.
  const categoryRows = (
    await db.select({ id: categories.id, name: categories.name, parentId: categories.parentId, kind: categories.kind }).from(categories)
  ).filter((c) => c.parentId === null && c.kind !== 'group');
  return {
    accountIds,
    rules: ruleRows,
    flagRules,
    categoryIdByName: new Map(categoryRows.map((c) => [c.name.toLowerCase(), c.id])),
  };
}

async function syncBanking(db: Db, plaid: PlaidPort, item: typeof plaidItems.$inferSelect, token: string, options: Options) {
  const { accounts: list } = await plaid.getAccounts(token);
  const accountIds = await saveAccounts(db, item.id, item.institutionName, list, options);
  const context = await loadContext(db, accountIds);
  const start = item.cursor;
  for (let attempt = 0; ; attempt += 1) {
    const pages = { added: [] as PlaidTransaction[], modified: [] as PlaidTransaction[], removed: [] as string[] };
    let cursor = start;
    try {
      for (let page = 0; page < 200; page += 1) {
        const result = await plaid.syncTransactions(token, cursor);
        pages.added.push(...result.added);
        pages.modified.push(...result.modified);
        pages.removed.push(...result.removed.map((r) => r.transaction_id));
        cursor = result.next_cursor || cursor;
        if (!result.has_more) break;
      }
    } catch (error) {
      if (
        error instanceof PlaidFailure &&
        error.code === 'TRANSACTIONS_SYNC_MUTATION_DURING_PAGINATION' &&
        attempt < 3
      ) {
        continue;
      }
      throw error;
    }
    const counts = await db.transaction(async (tx) => {
      const result = await applyTransactions(tx as unknown as Db, pages.added, pages.modified, pages.removed, context);
      await tx.update(plaidItems).set({ cursor }).where(eq(plaidItems.id, item.id));
      return result;
    });
    const { newRows, ...rest } = counts;
    return { ...rest, holdings: 0, newTransactions: newRows };
  }
}

async function syncInvestments(db: Db, plaid: PlaidPort, item: typeof plaidItems.$inferSelect, token: string, options: Options) {
  const data = await plaid.getHoldings(token);
  const accountIds = await saveAccounts(db, item.id, item.institutionName, data.accounts, options);
  const securityIds = new Map<string, number>();
  // Names already saved, so a placeholder like "Ant - Nasdaq" never replaces a real one.
  const knownNames = new Map<string, string>();
  const plaidSecurityIds = data.securities.map((s) => s.security_id);
  for (let i = 0; i < plaidSecurityIds.length; i += 500) {
    const rows = await db
      .select({ plaidId: securities.plaidSecurityId, name: securities.name })
      .from(securities)
      .where(inArray(securities.plaidSecurityId, plaidSecurityIds.slice(i, i + 500)));
    for (const r of rows) knownNames.set(r.plaidId, r.name);
  }
  for (const security of data.securities) {
    const fields = {
      ticker: security.ticker_symbol,
      name: betterSecurityName(
        security.name ?? security.ticker_symbol ?? 'Unknown',
        knownNames.get(security.security_id),
        security.ticker_symbol,
      ),
      type: security.type,
      isCash: security.is_cash_equivalent === true,
    };
    const [row] = await db
      .insert(securities)
      .values({ plaidSecurityId: security.security_id, ...fields })
      .onConflictDoUpdate({ target: securities.plaidSecurityId, set: fields })
      .returning({ id: securities.id });
    if (row) securityIds.set(security.security_id, row.id);
  }
  let count = 0;
  for (const [plaidAccountId, account] of accountIds) {
    const positions = new Map<number, typeof holdings.$inferInsert>();
    for (const h of data.holdings) {
      if (h.account_id !== plaidAccountId || !usd(h.iso_currency_code)) continue;
      const securityId = securityIds.get(h.security_id);
      if (securityId === undefined) continue;
      const before = positions.get(securityId);
      const value = toCents(h.institution_value);
      const cost = h.cost_basis === null ? null : toCents(h.cost_basis);
      positions.set(securityId, {
        accountId: account.id,
        securityId,
        quantity: (before?.quantity ?? 0) + h.quantity,
        price: h.institution_price,
        priceDate: h.institution_price_as_of,
        valueCents: (before?.valueCents ?? 0) + value,
        costBasisCents: !before
          ? cost
          : before.costBasisCents == null || cost === null
            ? null
            : before.costBasisCents + cost,
        updatedAt: options.now ?? new Date(),
      });
    }
    // A position the brokerage sent with no cost basis keeps the last known cost while its share
    // count is unchanged (costToSave), so the gain doesn't flip between refreshes.
    const saved = await db
      .select({ securityId: holdings.securityId, quantity: holdings.quantity, costBasisCents: holdings.costBasisCents })
      .from(holdings)
      .where(eq(holdings.accountId, account.id));
    const before = new Map(saved.map((r) => [r.securityId, r]));
    const kept: number[] = [];
    for (const position of positions.values()) {
      const cost = costToSave(before.get(position.securityId), { quantity: position.quantity, costBasisCents: position.costBasisCents ?? null });
      position.costBasisCents = cost.costBasisCents;
      if (cost.kept) kept.push(position.securityId);
    }
    const keep = [...positions.keys()];
    await db.transaction(async (tx) => {
      await tx
        .delete(holdings)
        .where(
          keep.length === 0
            ? eq(holdings.accountId, account.id)
            : and(eq(holdings.accountId, account.id), notInArray(holdings.securityId, keep)),
        );
      for (const position of positions.values()) {
        const { accountId: _a, securityId: _s, ...set } = position;
        void _a;
        void _s;
        await tx
          .insert(holdings)
          .values(position)
          .onConflictDoUpdate({ target: [holdings.accountId, holdings.securityId], set });
      }
      await dropStaleOverrides(tx, account.id);
    });
    if (kept.length) {
      // Said so in Recent problems: the cost shown is the one the brokerage sent last time.
      await recordEvent(
        db,
        'holdings',
        `${item.institutionName} sent no cost basis for ${kept.length} holding${kept.length === 1 ? '' : 's'} in ${data.accounts.find((a) => a.account_id === plaidAccountId)?.name ?? 'an account'} with the same shares as before; kept the last cost it sent`,
        { accountId: account.id, securityIds: kept },
      ).catch(() => undefined);
    }
    count += positions.size;
  }
  return { added: 0, updated: 0, removed: 0, holdings: count };
}

const FRIENDLY: Record<string, string> = {
  ITEM_LOGIN_REQUIRED: 'needs you to sign in again. Tap Reconnect.',
  PRODUCT_NOT_READY: 'is still preparing your history. Try again in a few minutes.',
  RATE_LIMIT_EXCEEDED: 'was refreshed too often. Try again in a few minutes.',
  INSTITUTION_DOWN: 'is not responding right now. Try again later.',
  INSTITUTION_NOT_RESPONDING: 'is not responding right now. Try again later.',
};

/** Pulls the latest balances and transactions (or holdings) for one connection. */
export async function syncItem(
  db: Db,
  plaid: PlaidPort,
  itemDbId: number,
  options: Options = {},
): Promise<SyncResult> {
  const [item] = await db.select().from(plaidItems).where(eq(plaidItems.id, itemDbId));
  if (!item) throw new Error('Connection not found');
  const base = { itemId: item.id, institution: item.institutionName };
  try {
    const token = decrypt(item.accessToken);
    const counts =
      item.kind === 'investments'
        ? await syncInvestments(db, plaid, item, token, options)
        : await syncBanking(db, plaid, item, token, options);
    await db
      .update(plaidItems)
      .set({ status: 'ok', error: null, lastSyncedAt: options.now ?? new Date() })
      .where(eq(plaidItems.id, item.id));
    return { ...base, ok: true, ...counts, message: null };
  } catch (error) {
    await recordEvent(db, 'sync', `${item.institutionName}: ${error instanceof Error ? error.message : 'sync failed'}`, {
      code: error instanceof PlaidFailure ? error.code : null,
    }).catch(() => console.error(`Sync failed for ${item.institutionName}`, error));
    const code = error instanceof PlaidFailure ? error.code : 'ERROR';
    const message = FRIENDLY[code]
      ? `${item.institutionName} ${FRIENDLY[code]}`
      : `${item.institutionName}: ${error instanceof Error ? error.message : 'sync failed'}`;
    const transient = code === 'PRODUCT_NOT_READY' || code === 'RATE_LIMIT_EXCEEDED';
    if (!transient) {
      await db
        .update(plaidItems)
        .set({ status: code === 'ITEM_LOGIN_REQUIRED' ? 'login_required' : 'error', error: message })
        .where(eq(plaidItems.id, item.id));
    }
    return {
      ...base,
      ok: false,
      needsLogin: code === 'ITEM_LOGIN_REQUIRED' && item.status !== 'login_required',
      added: 0,
      updated: 0,
      removed: 0,
      holdings: 0,
      message,
    };
  }
}

export async function syncAll(db: Db, plaid: PlaidPort, options: Options = {}): Promise<SyncResult[]> {
  const items = await db.select({ id: plaidItems.id }).from(plaidItems);
  const results: SyncResult[] = [];
  for (const item of items) results.push(await syncItem(db, plaid, item.id, options));
  return results;
}

/** Stops Plaid access. Accounts and their history stay, so past reports keep working. */
/**
 * Preview deployments (staging included) run on a copy of the production database, so they hold
 * the same Plaid access tokens as production. Telling Plaid to remove a connection from there
 * would break it in production too.
 */
export function sharesBankLinksWithProduction(): boolean {
  return process.env.VERCEL_ENV === 'preview';
}

export async function disconnectItem(
  db: Db,
  plaid: PlaidPort,
  itemDbId: number,
  { keepPlaidLink = sharesBankLinksWithProduction() }: { keepPlaidLink?: boolean } = {},
): Promise<void> {
  const [item] = await db.select().from(plaidItems).where(eq(plaidItems.id, itemDbId));
  if (!item) return;
  if (!keepPlaidLink) {
    try {
      await plaid.removeItem(decrypt(item.accessToken));
    } catch (error) {
      const gone =
        error instanceof PlaidFailure &&
        (error.code === 'ITEM_NOT_FOUND' || error.code === 'INVALID_ACCESS_TOKEN');
      if (!gone) throw error;
    }
  }
  await db.delete(plaidItems).where(eq(plaidItems.id, itemDbId));
}

export async function accessTokenFor(db: Db, itemDbId: number): Promise<string> {
  const [item] = await db.select().from(plaidItems).where(eq(plaidItems.id, itemDbId));
  if (!item) throw new Error('Connection not found');
  return decrypt(item.accessToken);
}
