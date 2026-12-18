import { and, eq, ilike, inArray, isNull, ne, or, sql } from 'drizzle-orm';
import { themeOrDefault, type ThemeKey } from '@/lib/themes';
import type { Db } from '@/db';
import {
  accounts,
  categories,
  merchantFlags,
  rules,
  transactions,
  pushSubscriptions,
  userSettings,
  type Area,
  type CategoryKind,
} from '@/db/schema';
import { toE164 } from '@/lib/phone';
import { formatHoldingSort, parseHoldingSort, type HoldingSort } from '@/lib/holding-groups';
import { addProperty } from '@/db/defaults';
import { enabledFeatures, featureChoices, usableFeatures, type FeatureKey, type FeatureSetup } from '@/lib/features';
import { featureSetup } from './feature-setup';
import { clearSplits } from './receipts';
import { ruleTextFor } from './rule-text';

export { ruleTextFor };

/**
 * Files one transaction under a category. With `remember`, a rule is saved for its merchant and
 * applied to every other transaction from that merchant that you have not filed by hand.
 */
export async function setTransactionCategory(
  db: Db,
  transactionId: number,
  categoryId: number | null,
  remember: boolean,
): Promise<{ alsoUpdated: number; ruleText: string | null }> {
  return db.transaction(async (raw) => {
    const tx = raw as unknown as Db;
    const [row] = await tx.select().from(transactions).where(eq(transactions.id, transactionId));
    if (!row) throw new Error('Transaction not found');
    await tx
      .update(transactions)
      .set({ categoryId, categorizedBy: categoryId === null ? null : 'user' })
      .where(eq(transactions.id, transactionId));
    // Filing it under one category undoes a split by a receipt; the receipt stays, unlinked.
    await clearSplits(tx, transactionId);
    if (!remember || categoryId === null) return { alsoUpdated: 0, ruleText: null };
    const match = ruleTextFor(row);
    if (!match) return { alsoUpdated: 0, ruleText: null };
    const [existing] = await tx
      .select({ id: rules.id })
      .from(rules)
      .where(and(sql`lower(${rules.match}) = ${match.toLowerCase()}`, isNull(rules.accountId)));
    if (existing) await tx.update(rules).set({ categoryId }).where(eq(rules.id, existing.id));
    else await tx.insert(rules).values({ match, categoryId });
    const alsoUpdated = await applyRuleText(tx, match, categoryId, transactionId);
    return { alsoUpdated, ruleText: match };
  });
}

/**
 * Files several transactions under one category at once (bug #19), or clears it with null. Each
 * counts as filed by hand, like picking it on one transaction; no merchant rule is saved. Returns
 * how many transactions were updated.
 */
export async function setTransactionsCategory(db: Db, transactionIds: number[], categoryId: number | null): Promise<number> {
  const ids = [...new Set(transactionIds)];
  if (ids.length === 0) return 0;
  return db.transaction(async (raw) => {
    const tx = raw as unknown as Db;
    if (categoryId !== null) {
      const [category] = await tx.select({ kind: categories.kind }).from(categories).where(eq(categories.id, categoryId));
      if (!category || category.kind === 'group') throw new Error('Pick a category, not a property heading');
    }
    const updated = await tx
      .update(transactions)
      .set({ categoryId, categorizedBy: categoryId === null ? null : 'user' })
      .where(inArray(transactions.id, ids))
      .returning({ id: transactions.id });
    // Same as one at a time: filing a split charge under one category undoes the receipt split.
    for (const { id } of updated) await clearSplits(tx, id);
    return updated.length;
  });
}

/** Files every matching transaction not filed by hand. Returns how many changed. */
export async function applyRuleText(db: Db, match: string, categoryId: number, skipId = 0) {
  const like = `%${match.replace(/[%_]/g, '')}%`;
  const updated = await db
    .update(transactions)
    .set({ categoryId, categorizedBy: 'rule' })
    .where(
      and(
        or(ilike(transactions.merchant, like), ilike(transactions.name, like)),
        or(isNull(transactions.categorizedBy), ne(transactions.categorizedBy, 'user')),
        ne(transactions.id, skipId),
        or(isNull(transactions.categoryId), ne(transactions.categoryId, categoryId)),
      ),
    )
    .returning({ id: transactions.id });
  return updated.length;
}

/**
 * Marks one transaction as recurring and/or a fixed cost. With `remember`, the marks are saved for
 * its merchant and applied to every other transaction from that merchant, past and future. Turning
 * both marks off with `remember` clears the merchant too.
 */
export async function setTransactionFlags(
  db: Db,
  transactionId: number,
  flags: { recurring: boolean; fixedCost: boolean },
  remember: boolean,
): Promise<{ alsoUpdated: number; merchant: string | null }> {
  return db.transaction(async (raw) => {
    const tx = raw as unknown as Db;
    const [row] = await tx.select().from(transactions).where(eq(transactions.id, transactionId));
    if (!row) throw new Error('Transaction not found');
    await tx
      .update(transactions)
      .set({ recurring: flags.recurring, fixedCost: flags.fixedCost })
      .where(eq(transactions.id, transactionId));
    const match = ruleTextFor(row);
    if (!remember || !match) return { alsoUpdated: 0, merchant: null };
    const existing = sql`lower(${merchantFlags.match}) = ${match.toLowerCase()}`;
    if (!flags.recurring && !flags.fixedCost) await tx.delete(merchantFlags).where(existing);
    else {
      const [saved] = await tx.select({ id: merchantFlags.id }).from(merchantFlags).where(existing);
      if (saved) await tx.update(merchantFlags).set(flags).where(eq(merchantFlags.id, saved.id));
      else await tx.insert(merchantFlags).values({ match, ...flags });
    }
    const like = `%${match.replace(/[%_]/g, '')}%`;
    const updated = await tx
      .update(transactions)
      .set({ recurring: flags.recurring, fixedCost: flags.fixedCost })
      .where(
        and(
          or(ilike(transactions.merchant, like), ilike(transactions.name, like)),
          ne(transactions.id, transactionId),
          or(ne(transactions.recurring, flags.recurring), ne(transactions.fixedCost, flags.fixedCost)),
        ),
      )
      .returning({ id: transactions.id });
    return { alsoUpdated: updated.length, merchant: match };
  });
}

export async function createRule(db: Db, match: string, categoryId: number) {
  const text = match.trim();
  if (text.length < 2) throw new Error('Type at least two letters to match');
  await db.insert(rules).values({ match: text, categoryId });
  return applyRuleText(db, text, categoryId);
}

export async function deleteRule(db: Db, id: number) {
  await db.delete(rules).where(eq(rules.id, id));
}

export async function updateTransaction(
  db: Db,
  id: number,
  patch: { notes?: string | null; excluded?: boolean; merchant?: string | null },
) {
  const set: Partial<typeof transactions.$inferInsert> = {};
  if (patch.notes !== undefined) set.notes = patch.notes?.trim() || null;
  if (patch.excluded !== undefined) set.excluded = patch.excluded;
  if (patch.merchant !== undefined) set.merchant = patch.merchant?.trim() || null;
  if (Object.keys(set).length) await db.update(transactions).set(set).where(eq(transactions.id, id));
}

export async function createCategory(
  db: Db,
  input: { name: string; kind: CategoryKind; area: Area; emoji?: string; parentId?: number | null },
) {
  const name = input.name.trim();
  if (!name) throw new Error('Give the category a name');
  const parentId = input.parentId ?? null;
  let area = input.kind === 'transfer' ? 'personal' : input.area;
  if (parentId !== null) {
    const [parent] = await db.select().from(categories).where(eq(categories.id, parentId));
    if (!parent || parent.kind !== 'group') throw new Error('That property no longer exists');
    if (input.kind !== 'income' && input.kind !== 'expense') throw new Error('A type is either income or a cost');
    area = parent.area;
  }
  const [taken] = await db
    .select({ id: categories.id })
    .from(categories)
    .where(
      and(
        sql`lower(${categories.name}) = ${name.toLowerCase()}`,
        parentId === null ? isNull(categories.parentId) : eq(categories.parentId, parentId),
      ),
    );
  if (taken) throw new Error(`There is already a category called ${name}${parentId === null ? '' : ' here'}`);
  const [max] = await db.select({ n: sql<number>`coalesce(max(sort_order), 0)::int` }).from(categories);
  await db.insert(categories).values({
    name,
    kind: input.kind,
    area,
    emoji: input.emoji?.trim() || (parentId === null ? '•' : input.kind === 'income' ? '💵' : '📦'),
    sortOrder: (max?.n ?? 0) + 1,
    parentId,
  });
}

/** A new investment property under Business investment, with the standard types. */
export async function createProperty(db: Db, name: string) {
  const clean = name.trim();
  if (!clean) throw new Error('Give the property a name, such as its street address');
  const [taken] = await db
    .select({ id: categories.id })
    .from(categories)
    .where(and(isNull(categories.parentId), sql`lower(${categories.name}) = ${clean.toLowerCase()}`));
  if (taken) throw new Error(`There is already a category called ${clean}`);
  const [max] = await db.select({ n: sql<number>`coalesce(max(sort_order), 0)::int` }).from(categories);
  return addProperty(db, clean, (max?.n ?? 0) + 1);
}

export async function updateCategory(
  db: Db,
  id: number,
  patch: { name?: string; area?: Area; emoji?: string },
) {
  const set: Partial<typeof categories.$inferInsert> = {};
  if (patch.name !== undefined) {
    const name = patch.name.trim();
    if (!name) throw new Error('Give the category a name');
    set.name = name;
  }
  if (patch.area !== undefined) set.area = patch.area;
  if (patch.emoji !== undefined) set.emoji = patch.emoji.trim() || '•';
  if (Object.keys(set).length) await db.update(categories).set(set).where(eq(categories.id, id));
}

/** Deletes a category. Its transactions go back to Review; rules using it are removed. */
export async function deleteCategory(db: Db, id: number) {
  await db.delete(categories).where(eq(categories.id, id));
}

/**
 * Saves what you put into an investment account, for brokerages that report a balance but no
 * holdings or cost. Null clears it. The balance still comes from the brokerage.
 */
export type CostBasisInput = { totalCents: number } | { shares: number; avgPrice: number } | null;

export async function setAccountCostBasis(db: Db, accountId: number, basis: CostBasisInput) {
  const [account] = await db.select({ type: accounts.type }).from(accounts).where(eq(accounts.id, accountId));
  if (!account) throw new Error('Account not found');
  if (account.type !== 'investment' && account.type !== 'retirement') {
    throw new Error('Only investment and retirement accounts have a cost basis');
  }
  let set: { costBasisCents: number | null; costShares: number | null; costAvgPrice: number | null };
  if (basis === null) set = { costBasisCents: null, costShares: null, costAvgPrice: null };
  else if ('totalCents' in basis) {
    if (!Number.isSafeInteger(basis.totalCents) || basis.totalCents <= 0) throw new Error('Enter the total you put in, more than zero');
    // A typed total replaces any shares × average cost.
    set = { costBasisCents: basis.totalCents, costShares: null, costAvgPrice: null };
  } else {
    const { shares, avgPrice } = basis;
    if (!Number.isFinite(shares) || shares <= 0) throw new Error('Enter the shares you own, more than zero');
    if (!Number.isFinite(avgPrice) || avgPrice <= 0) throw new Error('Enter the average cost per share, more than zero');
    const totalCents = Math.round(shares * avgPrice * 100);
    if (!Number.isSafeInteger(totalCents) || totalCents <= 0) throw new Error('Shares × average cost is too large or too small');
    set = { costBasisCents: totalCents, costShares: shares, costAvgPrice: avgPrice };
  }
  await db.update(accounts).set(set).where(eq(accounts.id, accountId));
}

export async function updateAccount(
  db: Db,
  id: number,
  patch: { name?: string; nickname?: string | null; hidden?: boolean },
) {
  const set: Partial<typeof accounts.$inferInsert> = {};
  if (patch.name?.trim()) set.name = patch.name.trim();
  // An empty nickname removes it, so the bank's name shows again.
  if (patch.nickname !== undefined) set.nickname = patch.nickname?.trim() || null;
  if (patch.hidden !== undefined) set.hidden = patch.hidden;
  if (Object.keys(set).length) await db.update(accounts).set(set).where(eq(accounts.id, id));
}

/** Saves or clears one person's phone number. Returns the stored form, or null when cleared. */
export async function setPhoneNumber(db: Db, userId: string, input: string): Promise<string | null> {
  const phoneNumber = input.trim() ? toE164(input) : null;
  if (input.trim() && !phoneNumber) {
    throw new Error('That does not look like a phone number. Use 10 digits, or start with + and the country code.');
  }
  await db
    .insert(userSettings)
    .values({ userId, phoneNumber, updatedAt: new Date() })
    .onConflictDoUpdate({ target: userSettings.userId, set: { phoneNumber, updatedAt: new Date() } });
  return phoneNumber;
}

export async function getPhoneNumber(db: Db, userId: string): Promise<string | null> {
  const [row] = await db
    .select({ phoneNumber: userSettings.phoneNumber })
    .from(userSettings)
    .where(eq(userSettings.userId, userId));
  return row?.phoneNumber ?? null;
}

/** Each person's own sort for Investments → Holdings. */
export async function getHoldingsSort(db: Db, userId: string): Promise<HoldingSort> {
  const [row] = await db.select({ holdingsSort: userSettings.holdingsSort }).from(userSettings).where(eq(userSettings.userId, userId));
  return parseHoldingSort(row?.holdingsSort);
}

export async function setHoldingsSort(db: Db, userId: string, sort: HoldingSort): Promise<HoldingSort> {
  const holdingsSort = formatHoldingSort(sort);
  await db
    .insert(userSettings)
    .values({ userId, holdingsSort, updatedAt: new Date() })
    .onConflictDoUpdate({ target: userSettings.userId, set: { holdingsSort, updatedAt: new Date() } });
  return sort;
}

/**
 * The features this person has on (Settings → Features). A feature this Tally can't have stays off
 * whatever they chose: bug reporting on a copy made with the installer, Ask Tally and the Tally agent
 * without a Gemini key.
 */
export async function getFeatures(db: Db, userId: string, setup: FeatureSetup = featureSetup()): Promise<Set<FeatureKey>> {
  const [row] = await db
    .select({ enabled: userSettings.enabledFeatures, disabled: userSettings.disabledFeatures })
    .from(userSettings)
    .where(eq(userSettings.userId, userId));
  return usableFeatures(enabledFeatures(row?.enabled, row?.disabled), setup);
}

/**
 * Saves which features this person has on; every other known feature is saved as off. A feature this
 * Tally can't have (`featureBlock`) is never saved as on. Returns the on list.
 */
export async function setFeatures(db: Db, userId: string, on: Iterable<string>, setup: FeatureSetup = featureSetup()): Promise<FeatureKey[]> {
  const { enabled, disabled } = featureChoices(usableFeatures(on, setup));
  const set = { enabledFeatures: enabled, disabledFeatures: disabled, updatedAt: new Date() };
  await db
    .insert(userSettings)
    .values({ userId, ...set })
    .onConflictDoUpdate({ target: userSettings.userId, set });
  return enabled;
}

/** This person's color theme (Settings → Features). */
export async function getColorTheme(db: Db, userId: string): Promise<ThemeKey> {
  const [row] = await db.select({ theme: userSettings.colorTheme }).from(userSettings).where(eq(userSettings.userId, userId));
  return themeOrDefault(row?.theme);
}

/** The color theme and whether this person also wants it on the app icon. */
export async function getThemeChoice(db: Db, userId: string): Promise<{ theme: ThemeKey; appIcon: boolean }> {
  const [row] = await db
    .select({ theme: userSettings.colorTheme, appIcon: userSettings.themeAppIcon })
    .from(userSettings)
    .where(eq(userSettings.userId, userId));
  return { theme: themeOrDefault(row?.theme), appIcon: row?.appIcon ?? false };
}

export async function setThemeAppIcon(db: Db, userId: string, on: boolean) {
  const set = { themeAppIcon: on, updatedAt: new Date() };
  await db
    .insert(userSettings)
    .values({ userId, ...set })
    .onConflictDoUpdate({ target: userSettings.userId, set });
}

export async function setColorTheme(db: Db, userId: string, theme: ThemeKey) {
  const set = { colorTheme: theme, updatedAt: new Date() };
  await db
    .insert(userSettings)
    .values({ userId, ...set })
    .onConflictDoUpdate({ target: userSettings.userId, set });
}

export async function savePushDevice(
  db: Db,
  userId: string,
  subscription: { endpoint: string; keys: { p256dh: string; auth: string } },
  deviceLabel: string,
) {
  const values = {
    userId,
    endpoint: subscription.endpoint,
    p256dh: subscription.keys.p256dh,
    auth: subscription.keys.auth,
    deviceLabel,
  };
  await db
    .insert(pushSubscriptions)
    .values(values)
    .onConflictDoUpdate({ target: pushSubscriptions.endpoint, set: values });
}

export async function removePushDevice(db: Db, userId: string, endpoint: string) {
  await db
    .delete(pushSubscriptions)
    .where(and(eq(pushSubscriptions.userId, userId), eq(pushSubscriptions.endpoint, endpoint)));
}

export async function listPushDevices(db: Db, userId: string) {
  return db
    .select({ id: pushSubscriptions.id, endpoint: pushSubscriptions.endpoint, deviceLabel: pushSubscriptions.deviceLabel })
    .from(pushSubscriptions)
    .where(eq(pushSubscriptions.userId, userId));
}

export type AlertPrefs = {
  largeChargeCents: number | null;
  review: boolean;
  connections: boolean;
  newTransactions: boolean;
  weekAhead: boolean;
};

export async function getNotificationPrefs(db: Db, userId: string): Promise<AlertPrefs> {
  const [row] = await db.select().from(userSettings).where(eq(userSettings.userId, userId));
  if (!row) return { largeChargeCents: 50000, review: true, connections: true, newTransactions: true, weekAhead: true };
  return {
    largeChargeCents: row.notifyLargeChargeCents ?? null,
    review: row.notifyReview,
    connections: row.notifyConnections,
    newTransactions: row.notifyNewTransactions,
    weekAhead: row.notifyWeekAhead,
  };
}

export async function saveNotificationPrefs(db: Db, userId: string, prefs: AlertPrefs) {
  const set = {
    notifyLargeChargeCents: prefs.largeChargeCents,
    notifyReview: prefs.review,
    notifyConnections: prefs.connections,
    notifyNewTransactions: prefs.newTransactions,
    notifyWeekAhead: prefs.weekAhead,
    updatedAt: new Date(),
  };
  await db
    .insert(userSettings)
    .values({ userId, ...set })
    .onConflictDoUpdate({ target: userSettings.userId, set });
}
