/**
 * This Tally's card list (Card fees vs. benefits): the cards Tally ships with, the shared card list
 * (`shared_card_products`), the household's own copies in `card_products`, and cards it looked up. Gemini's lookups and monthly
 * re-checks wait in `card_product_updates` until someone applies them.
 */
import { createHash } from 'node:crypto';
import { and, desc, eq } from 'drizzle-orm';
import type { Db } from '@/db';
import { accounts, aiRequests, aiSuggestions, cardProducts, cardProductUpdates, sharedCardProducts } from '@/db/schema';
import { CARD_PRODUCTS, type CardProduct } from '@/lib/card-catalog';
import { cardProductSchema, fromData, keyFrom, productChanges, toData, type CardProductData, type ProductChange } from '@/lib/card-product-data';
import { buildLookupPrompt, readLookup, type ResearchSource } from '@/lib/card-research';
import { AI_REQUEST_STALE_MS } from './ai-requests';
import type { CardResearchPort } from './card-research';
import { listCategories } from './data';

export type ProductSource = 'bundled' | 'shared' | 'edited' | 'lookup' | 'recheck';
export type ProductInfo = {
  key: string;
  name: string;
  source: ProductSource;
  /** Tally ships with this card. */
  bundled: boolean;
  /** The shared card list has this card. */
  shared: boolean;
  checkedOn: string;
};

/**
 * Every card this Tally knows, as Tally tracks them, with where each came from. Which copy wins:
 * the household's own edit, then the shared card list (reviewed before it's published), then a
 * Gemini lookup or re-check, then the list Tally ships with.
 */
export async function listCardProducts(db: Db): Promise<{ products: CardProduct[]; info: Map<string, ProductInfo> }> {
  const saved = new Map<string, { data: CardProductData; source: ProductSource }>();
  for (const row of await db.select().from(cardProducts)) {
    const parsed = cardProductSchema.safeParse(row.data);
    if (parsed.success) saved.set(row.key, { data: parsed.data, source: row.source });
    else console.error(`Card ${row.key} in card_products doesn't pass its checks; skipping it`);
  }
  const shared = new Map<string, CardProductData>();
  for (const row of await db.select().from(sharedCardProducts)) {
    const parsed = cardProductSchema.safeParse(row.data);
    if (parsed.success) shared.set(row.key, parsed.data);
  }
  const bundled = new Map(CARD_PRODUCTS.map((p) => [p.key, p]));
  const keys = [...new Set([...bundled.keys(), ...shared.keys(), ...saved.keys()])];
  const products: CardProduct[] = [];
  const info = new Map<string, ProductInfo>();
  for (const key of keys) {
    const own = saved.get(key);
    const fromShared = shared.get(key);
    const [product, source]: [CardProduct, ProductSource] =
      own?.source === 'edited'
        ? [fromData(own.data), 'edited']
        : fromShared
          ? [fromData(fromShared), 'shared']
          : own
            ? [fromData(own.data), own.source]
            : [bundled.get(key)!, 'bundled'];
    products.push(product);
    info.set(key, { key, name: product.name, source, bundled: bundled.has(key), shared: Boolean(fromShared), checkedOn: product.checkedOn });
  }
  return { products, info };
}

/** One card's data as it stands here (the household's copy, else Tally's own). */
export async function cardProductData(db: Db, key: string): Promise<CardProductData | null> {
  const { products } = await listCardProducts(db);
  const product = products.find((p) => p.key === key);
  return product ? toData(product) : null;
}

/** Saves the household's copy of a card, after checking every value. */
export async function saveCardProduct(db: Db, input: unknown, source: Exclude<ProductSource, 'bundled' | 'shared'>, userId: string | null): Promise<CardProductData> {
  const data = cardProductSchema.parse(input);
  const set = { data, source, updatedBy: userId, updatedAt: new Date() };
  await db.insert(cardProducts).values({ key: data.key, ...set }).onConflictDoUpdate({ target: cardProducts.key, set });
  return data;
}

/** Drops the household's copy, going back to the shared card list or the list Tally ships with. */
export async function resetCardProduct(db: Db, key: string) {
  const { info } = await listCardProducts(db);
  const card = info.get(key);
  if (!card || (!card.bundled && !card.shared)) throw new Error('This card isn’t in the shared list or the one Tally ships with, so there’s nothing to go back to.');
  await db.delete(cardProducts).where(eq(cardProducts.key, key));
}

/** A key for a newly looked-up card that no other card uses. */
async function freshKey(db: Db, name: string): Promise<string> {
  const { info } = await listCardProducts(db);
  const base = keyFrom(name).slice(0, 34);
  let key = base;
  for (let n = 2; info.has(key) || key === 'other'; n += 1) key = `${base}_${n}`;
  return key;
}

export type LookupResult = { status: 'unchanged'; key: string } | { status: 'proposed'; id: number; key: string; changes: ProductChange[] };

/**
 * Looks a card up (a new one by name, or `key` to re-check one Tally has). When nothing changed,
 * the card's checked date moves to today; otherwise the findings wait in `card_product_updates`
 * for someone to apply. The call counts toward the shared daily AI cap.
 */
export async function lookupCard(
  db: Db,
  research: CardResearchPort,
  input: { key?: string; name?: string; issuer?: string | null; accountId?: number | null; userId: string | null; today: string },
): Promise<LookupResult> {
  const current = input.key ? await cardProductData(db, input.key) : null;
  if (input.key && !current) throw new Error('Unknown card.');
  const name = current?.name ?? input.name?.trim();
  if (!name) throw new Error('Type the card’s name.');
  const key = current?.key ?? (await freshKey(db, name));
  const categories = (await listCategories(db)).filter((c) => c.kind === 'expense').map((c) => c.name);
  const prompt = buildLookupPrompt({ name, issuer: current?.issuer ?? input.issuer, current, today: input.today, categories });
  // Without search, only a new card gets an answer: a known card's re-check would only repeat old news.
  const answer = await research.research(prompt, { allowUnsearched: !current });
  // Counted like every other Gemini call (aiCallsInLastDay), so lookups share the daily cap.
  await db.insert(aiSuggestions).values({
    topic: `card-lookup:${key}`,
    fingerprint: createHash('sha256').update(prompt).digest('hex').slice(0, 40),
    content: answer.text.slice(0, 20_000),
    model: research.model,
  });
  const { data, notes } = readLookup(answer.text, { key, today: input.today, categories, current, sources: answer.sources });
  const changes = productChanges(current, data);
  if (current && changes.length === 0 && answer.searched) {
    await saveCardProduct(db, { ...current, checkedOn: input.today }, 'recheck', input.userId);
    return { status: 'unchanged', key };
  }
  // Only the newest findings for a card wait: older ones are dismissed.
  await db
    .update(cardProductUpdates)
    .set({ status: 'dismissed', decidedAt: new Date() })
    .where(and(eq(cardProductUpdates.productKey, key), eq(cardProductUpdates.status, 'pending')));
  const [row] = await db
    .insert(cardProductUpdates)
    .values({
      productKey: key,
      accountId: input.accountId ?? null,
      kind: current ? 'recheck' : 'lookup',
      data,
      sources: answer.sources satisfies ResearchSource[],
      notes,
      searched: answer.searched,
      createdBy: input.userId,
    })
    .returning({ id: cardProductUpdates.id });
  return { status: 'proposed', id: row!.id, key, changes };
}

export type CardUpdate = {
  id: number;
  productKey: string;
  accountId: number | null;
  kind: 'lookup' | 'recheck';
  status: 'pending' | 'applied' | 'dismissed';
  data: CardProductData;
  current: CardProductData | null;
  changes: ProductChange[];
  sources: ResearchSource[];
  notes: string[];
  /** False: Gemini couldn't search the web, so this is only what it already knew. */
  searched: boolean;
  createdAt: Date;
};

async function toUpdate(db: Db, row: typeof cardProductUpdates.$inferSelect): Promise<CardUpdate | null> {
  const parsed = cardProductSchema.safeParse(row.data);
  if (!parsed.success) return null;
  const current = await cardProductData(db, row.productKey);
  return {
    id: row.id,
    productKey: row.productKey,
    accountId: row.accountId,
    kind: row.kind,
    status: row.status,
    data: parsed.data,
    current,
    changes: productChanges(current, parsed.data),
    sources: (row.sources as ResearchSource[]) ?? [],
    notes: (row.notes as string[]) ?? [],
    searched: row.searched,
    createdAt: row.createdAt,
  };
}

/** Findings waiting for someone, newest first. */
export async function pendingCardUpdates(db: Db): Promise<CardUpdate[]> {
  const rows = await db.select().from(cardProductUpdates).where(eq(cardProductUpdates.status, 'pending')).orderBy(desc(cardProductUpdates.createdAt));
  const out: CardUpdate[] = [];
  for (const row of rows) {
    const update = await toUpdate(db, row);
    if (update) out.push(update);
  }
  return out;
}

export async function cardUpdate(db: Db, id: number): Promise<CardUpdate | null> {
  const [row] = await db.select().from(cardProductUpdates).where(eq(cardProductUpdates.id, id));
  return row ? toUpdate(db, row) : null;
}

/** Applies findings: they become the household's copy of the card (and the card's product, for a lookup made from a card). */
export async function applyCardUpdate(db: Db, id: number, userId: string | null) {
  const update = await cardUpdate(db, id);
  if (!update || update.status !== 'pending') throw new Error('This update was already applied or dismissed.');
  // The shared list outranks Gemini's copies, so a finding applied to a shared card is kept as the household's own edit.
  const shared = (await listCardProducts(db)).info.get(update.productKey)?.shared ?? false;
  await saveCardProduct(db, update.data, shared ? 'edited' : update.kind, userId);
  await db.update(cardProductUpdates).set({ status: 'applied', decidedBy: userId, decidedAt: new Date() }).where(eq(cardProductUpdates.id, id));
  if (update.accountId) {
    await db.update(accounts).set({ cardProduct: update.productKey }).where(and(eq(accounts.id, update.accountId), eq(accounts.type, 'credit_card')));
  }
  return update.data;
}

export async function dismissCardUpdate(db: Db, id: number, userId: string | null) {
  const [row] = await db
    .update(cardProductUpdates)
    .set({ status: 'dismissed', decidedBy: userId, decidedAt: new Date() })
    .where(and(eq(cardProductUpdates.id, id), eq(cardProductUpdates.status, 'pending')))
    .returning({ id: cardProductUpdates.id });
  if (!row) throw new Error('This update was already applied or dismissed.');
}

/** Whether a card already has findings waiting (a re-check then waits). */
export async function hasPendingUpdate(db: Db, key: string) {
  const [row] = await db
    .select({ id: cardProductUpdates.id })
    .from(cardProductUpdates)
    .where(and(eq(cardProductUpdates.productKey, key), eq(cardProductUpdates.status, 'pending')))
    .limit(1);
  return Boolean(row);
}


/** The background request's topic: one per card, or per account for a card Tally doesn't know yet. */
export const lookupTopic = (input: { key?: string | null; accountId?: number | null }) =>
  input.key ? `card-lookup:${input.key}` : `card-lookup:account-${input.accountId ?? 0}`;

export type LookupState = { status: 'none' | 'running' | 'done' } | { status: 'failed'; error: string };

/** Where a lookup stands, from its background request (a run cut off past the time limit failed). */
export async function lookupState(db: Db, topic: string, now = new Date()): Promise<LookupState> {
  const [row] = await db.select().from(aiRequests).where(eq(aiRequests.topic, topic)).orderBy(desc(aiRequests.startedAt), desc(aiRequests.id)).limit(1);
  if (!row) return { status: 'none' };
  if (row.status === 'running') {
    return now.getTime() - row.startedAt.getTime() > AI_REQUEST_STALE_MS ? { status: 'failed', error: 'The lookup took too long. Try again.' } : { status: 'running' };
  }
  return row.status === 'failed' ? { status: 'failed', error: row.error ?? 'The lookup failed. Try again.' } : { status: 'done' };
}
