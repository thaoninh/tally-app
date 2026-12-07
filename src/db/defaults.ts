import { sql } from 'drizzle-orm';
import type { Db } from './index';
import { categories, type Area, type CategoryKind } from './schema';

type Starter = { name: string; kind: CategoryKind; area: Area; emoji: string };

/** The types each investment property starts with. Add or remove them per property in Settings. */
export const PROPERTY_TYPES: { name: string; kind: 'income' | 'expense'; emoji: string }[] = [
  { name: 'Rent', kind: 'income', emoji: '🏘️' },
  { name: 'Other income', kind: 'income', emoji: '💰' },
  { name: 'Mortgage', kind: 'expense', emoji: '🏦' },
  { name: 'Repairs & maintenance', kind: 'expense', emoji: '🔧' },
  { name: 'Property management', kind: 'expense', emoji: '🗝️' },
  { name: 'Property tax', kind: 'expense', emoji: '📜' },
  { name: 'Insurance & HOA', kind: 'expense', emoji: '🛡️' },
  { name: 'Utilities', kind: 'expense', emoji: '💡' },
  { name: 'Other costs', kind: 'expense', emoji: '📦' },
];

/** A new Tally starts with one business investment property; add more in Settings → Business investment. */
export const STARTER_PROPERTIES = ['Property 1'];

export const STARTER_CATEGORIES: Starter[] = [
  // Income
  { name: 'Paycheck', kind: 'income', area: 'job', emoji: '💼' },
  { name: 'Bonus', kind: 'income', area: 'job', emoji: '🎯' },
  { name: 'Business income', kind: 'income', area: 'business', emoji: '🧾' },
  { name: 'Statement credit', kind: 'income', area: 'card_benefit', emoji: '💳' },
  { name: 'Points redemption', kind: 'income', area: 'card_benefit', emoji: '✨' },
  { name: 'Cash back', kind: 'income', area: 'card_benefit', emoji: '💵' },
  { name: 'Sign-up bonus', kind: 'income', area: 'card_benefit', emoji: '🎁' },
  { name: 'Interest & dividends', kind: 'income', area: 'personal', emoji: '🏦' },
  { name: 'Refunds & other income', kind: 'income', area: 'personal', emoji: '↩️' },
  // Personal spending
  { name: 'Mortgage & rent', kind: 'expense', area: 'personal', emoji: '🏠' },
  { name: 'Groceries', kind: 'expense', area: 'personal', emoji: '🛒' },
  { name: 'Restaurants', kind: 'expense', area: 'personal', emoji: '🍽️' },
  { name: 'Coffee', kind: 'expense', area: 'personal', emoji: '☕' },
  { name: 'Utilities', kind: 'expense', area: 'personal', emoji: '💡' },
  { name: 'Phone & internet', kind: 'expense', area: 'personal', emoji: '📶' },
  { name: 'Subscriptions', kind: 'expense', area: 'personal', emoji: '🔁' },
  { name: 'Gas & car', kind: 'expense', area: 'personal', emoji: '🚗' },
  { name: 'Travel', kind: 'expense', area: 'personal', emoji: '✈️' },
  { name: 'Shopping', kind: 'expense', area: 'personal', emoji: '🛍️' },
  { name: 'Health', kind: 'expense', area: 'personal', emoji: '🩺' },
  { name: 'Kids & education', kind: 'expense', area: 'personal', emoji: '🎒' },
  { name: 'Entertainment', kind: 'expense', area: 'personal', emoji: '🎬' },
  { name: 'Insurance', kind: 'expense', area: 'personal', emoji: '🛡️' },
  { name: 'Taxes', kind: 'expense', area: 'personal', emoji: '🏛️' },
  { name: 'Gifts & donations', kind: 'expense', area: 'personal', emoji: '🎀' },
  { name: 'Fees', kind: 'expense', area: 'personal', emoji: '⚠️' },
  { name: 'Other spending', kind: 'expense', area: 'personal', emoji: '📦' },
  // Business
  { name: 'Software & tools', kind: 'expense', area: 'business', emoji: '💻' },
  { name: 'Business travel', kind: 'expense', area: 'business', emoji: '🧳' },
  { name: 'Business meals', kind: 'expense', area: 'business', emoji: '🥪' },
  { name: 'Office & supplies', kind: 'expense', area: 'business', emoji: '📎' },
  { name: 'Professional services', kind: 'expense', area: 'business', emoji: '⚖️' },
  { name: 'Advertising', kind: 'expense', area: 'business', emoji: '📣' },
  // Money moving between your own accounts: left out of income and spending.
  { name: 'Transfer', kind: 'transfer', area: 'personal', emoji: '🔄' },
  { name: 'Credit card payment', kind: 'transfer', area: 'personal', emoji: '🧾' },
  { name: 'Investment contribution', kind: 'transfer', area: 'personal', emoji: '📈' },
];

/** Adds the starter categories to an empty database. Your own changes are never overwritten. */
export async function ensureDefaultCategories(db: Db): Promise<void> {
  const [row] = await db.select({ n: sql<number>`count(*)::int` }).from(categories);
  if ((row?.n ?? 0) > 0) return;
  await db
    .insert(categories)
    .values(STARTER_CATEGORIES.map((c, sortOrder) => ({ ...c, sortOrder })))
    .onConflictDoNothing();
  for (const [i, name] of STARTER_PROPERTIES.entries()) await addProperty(db, name, 100 + i);
}

/** Creates an investment property with the standard types under it. Returns its id. */
export async function addProperty(db: Db, name: string, sortOrder = 100): Promise<number> {
  const [group] = await db
    .insert(categories)
    .values({ name, kind: 'group', area: 'rental', emoji: '🏠', sortOrder })
    .returning({ id: categories.id });
  await db.insert(categories).values(
    PROPERTY_TYPES.map((t, order) => ({ ...t, area: 'rental' as const, sortOrder: order, parentId: group!.id })),
  );
  return group!.id;
}
