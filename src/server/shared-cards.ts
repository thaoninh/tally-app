/**
 * Downloads the shared card list (`src/lib/shared-cards.ts`) into `shared_card_products`, once a day
 * from the cron and when someone asks on Fees vs. benefits. Tally only downloads: it sends nothing
 * about the household. A failed download keeps the list from before.
 */
import { eq, notInArray } from 'drizzle-orm';
import type { Db } from '@/db';
import { sharedCardFeed, sharedCardProducts } from '@/db/schema';
import { productChanges, type CardProductData } from '@/lib/card-product-data';
import { readSharedFile, SHARED_MAX_BYTES, sharedFileUrl, sharedRepo } from '@/lib/shared-cards';
import { cardProductData } from './card-products';
import { cardPeople, cardReview } from './card-review';
import { notifyUser, type Sender } from './notify';

/** `CARD_DATA_REPO` ("owner/name", or "off"); the default is the list Tally's maintainer keeps. */
export const cardDataRepo = () => sharedRepo(process.env.CARD_DATA_REPO);

export type SharedFetcher = (url: string, init: RequestInit) => Promise<Response>;
export type SharedFeed = typeof sharedCardFeed.$inferSelect;

export async function sharedCardFeedState(db: Db): Promise<SharedFeed | null> {
  const [row] = await db.select().from(sharedCardFeed).where(eq(sharedCardFeed.id, 1));
  return row ?? null;
}

async function recordFeed(db: Db, values: Omit<typeof sharedCardFeed.$inferInsert, 'id'>) {
  const set = { ...values, checkedAt: values.checkedAt ?? new Date() };
  await db.insert(sharedCardFeed).values({ id: 1, ...set }).onConflictDoUpdate({ target: sharedCardFeed.id, set });
}

export type SharedRefresh = 'off' | 'feature-off' | 'unchanged' | `updated:${number}` | 'failed';

/**
 * Gets the latest shared list. Cards someone uses that changed (and that the household hasn't
 * edited itself) get one notice each for everyone with the feature on.
 */
export async function refreshSharedCards(
  db: Db,
  options: { today: string; repo?: string | null; fetcher?: SharedFetcher; send?: Sender; now?: Date },
): Promise<SharedRefresh> {
  const repo = options.repo === undefined ? cardDataRepo() : options.repo;
  if (!repo) return 'off';
  const people = await cardPeople(db);
  if (people.length === 0) return 'feature-off';
  const now = options.now ?? new Date();
  const feed = await sharedCardFeedState(db);
  const fetcher = options.fetcher ?? fetch;
  try {
    const etag = feed?.repo === repo && feed.error === null ? feed.etag : null;
    const response = await fetcher(sharedFileUrl(repo), {
      headers: etag ? { 'if-none-match': etag } : {},
      cache: 'no-store',
      signal: AbortSignal.timeout(15_000),
    });
    if (response.status === 304) {
      await recordFeed(db, { repo, etag, updatedOn: feed?.updatedOn ?? null, cardCount: feed?.cardCount ?? 0, skipped: feed?.skipped ?? [], checkedAt: now, error: null });
      return 'unchanged';
    }
    if (!response.ok) throw new Error(`GitHub answered ${response.status} for ${sharedFileUrl(repo)}.`);
    if (Number(response.headers.get('content-length') ?? 0) > SHARED_MAX_BYTES) throw new Error('The shared card list is too big.');
    const file = readSharedFile(await response.text());

    // The cards in use, as they stand before the new list.
    const inUse = [...new Set((await cardReview(db, options.today)).cards.map((c) => c.catalog?.key).filter((k): k is string => Boolean(k)))];
    const before = new Map<string, CardProductData | null>();
    for (const key of inUse) before.set(key, await cardProductData(db, key));

    const keys = file.cards.map((c) => c.key);
    await db.transaction(async (tx) => {
      await tx.delete(sharedCardProducts).where(notInArray(sharedCardProducts.key, keys));
      for (const data of file.cards) {
        const set = { data, updatedAt: now };
        await tx.insert(sharedCardProducts).values({ key: data.key, ...set }).onConflictDoUpdate({ target: sharedCardProducts.key, set });
      }
    });
    await recordFeed(db, {
      repo,
      etag: response.headers.get('etag'),
      updatedOn: file.updatedOn,
      cardCount: file.cards.length,
      skipped: file.skipped,
      checkedAt: now,
      error: null,
    });
    if (file.skipped.length > 0) console.error(`Shared card list: skipped ${file.skipped.join('; ')}`);

    for (const key of inUse) {
      const after = await cardProductData(db, key);
      const was = before.get(key) ?? null;
      if (!after || !was) continue;
      const changes = productChanges(was, after);
      if (changes.length === 0) continue;
      const notice = {
        title: `${after.name}: benefits updated`,
        body: `${changes
          .slice(0, 3)
          .map((c) => c.label)
          .join(' · ')}${changes.length > 3 ? ' · …' : ''}. From the shared card list, checked ${after.checkedOn}.`,
        url: `/accounts/cards/products/${encodeURIComponent(key)}`,
        tag: `card-shared-${key}-${file.updatedOn}`,
      };
      for (const userId of people) await notifyUser(db, userId, notice, options.send);
    }
    return `updated:${file.cards.length}`;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error('Shared card list failed', message);
    await recordFeed(db, {
      repo,
      etag: feed?.etag ?? null,
      updatedOn: feed?.updatedOn ?? null,
      cardCount: feed?.cardCount ?? 0,
      skipped: feed?.skipped ?? [],
      checkedAt: now,
      error: message.slice(0, 300),
    });
    return 'failed';
  }
}
