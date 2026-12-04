import { and, desc, eq, inArray } from 'drizzle-orm';
import { createHash } from 'node:crypto';
import type { Db } from '@/db';
import { accounts, aiSuggestions, cardPerks, notifications, user } from '@/db/schema';
import { OTHER_CARD } from '@/lib/card-catalog';
import { categoryLabel } from '@/lib/categories';
import { cardWarnings, daysFrom, type CardWarning } from '@/lib/card-warnings';
import { buildCardPrompt, reviewCards, type CardsReview } from '@/lib/card-review';
import type { AiPort } from './ai';
import { aiState, forBrowser } from './ai-requests';
import { AI_DAILY_LIMIT, aiCallsInLastDay, type Advice } from './advice';
import { countedTransactions, listAccounts, listCategories } from './data';
import { getFeatures } from './mutations';
import { notifyUser, sendToUser, type Sender } from './notify';
import { hasPendingUpdate, listCardProducts, lookupCard } from './card-products';
import { SearchRefused, type CardResearchPort } from './card-research';

/** The ai_suggestions / ai_requests topic of Gemini's card review (bug #34). */
export const CARD_TOPIC = 'cards';

const addDays = (iso: string, days: number) => new Date(Date.parse(`${iso}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);

/** The last 12 months, ending today: long enough to hold one annual fee per card. */
export const cardWindow = (today: string) => ({ from: addDays(today, -364), to: today });

/** Every visible credit card's fee vs. benefits over the last 12 months, from Cash flow's counted rows. */
export async function cardReview(db: Db, today: string): Promise<CardsReview> {
  const window = cardWindow(today);
  const [accountList, categories, rows, products, perks, catalog] = await Promise.all([
    listAccounts(db),
    listCategories(db),
    countedTransactions(db, window.from, window.to),
    db.select({ id: accounts.id, cardProduct: accounts.cardProduct }).from(accounts),
    db.select().from(cardPerks),
    listCardProducts(db),
  ]);
  const productOf = new Map(products.map((p) => [p.id, p.cardProduct]));
  const cards = accountList
    .filter((a) => a.type === 'credit_card' && !a.hidden)
    .map((a) => ({ id: a.id, name: a.name, institutionName: a.institutionName, cardProduct: productOf.get(a.id) ?? null }));
  const choices = new Map(perks.map((p) => [`${p.accountId}:${p.benefitKey}`, p.using]));
  const byId = new Map(categories.map((c) => [c.id, c]));
  const nameOf = (id: number | null) => {
    const category = id === null ? undefined : byId.get(id);
    return category ? categoryLabel(category, byId) : 'No category';
  };
  return reviewCards(cards, rows, nameOf, window, (accountId, key) => choices.get(`${accountId}:${key}`) ?? null, catalog.products);
}

const fingerprintOf = (prompt: string) => createHash('sha256').update(prompt).digest('hex').slice(0, 40);

/** Gemini's saved review for exactly these numbers (new numbers need a new review). */
export async function savedCardAdvice(db: Db, prompt: string | null, now = new Date()): Promise<Advice | null> {
  if (!prompt) return null;
  const [saved] = await db
    .select()
    .from(aiSuggestions)
    .where(and(eq(aiSuggestions.topic, CARD_TOPIC), eq(aiSuggestions.fingerprint, fingerprintOf(prompt))))
    .orderBy(desc(aiSuggestions.createdAt))
    .limit(1);
  if (!saved) return null;
  const callsLeft = Math.max(0, AI_DAILY_LIMIT - (await aiCallsInLastDay(db, now)));
  return { text: saved.content, cached: true, createdAt: saved.createdAt, callsLeft };
}

/** Where Gemini's card review stands: being written, failed, or saved. */
export async function cardAdviceState(db: Db, prompt: string | null) {
  return forBrowser(await aiState(db, CARD_TOPIC, () => savedCardAdvice(db, prompt)));
}

/** The prompt for today's numbers; null when no card has any activity. */
export async function cardPrompt(db: Db, today: string): Promise<string | null> {
  return buildCardPrompt(await cardReview(db, today));
}

/** Asks Gemini (within the shared daily cap) and saves the answer for these numbers. */
export async function cardAdvice(db: Db, ai: AiPort, today: string, options: { refresh?: boolean; now?: Date } = {}): Promise<Advice> {
  const now = options.now ?? new Date();
  const prompt = await cardPrompt(db, today);
  if (!prompt) throw new Error('No credit card has fees, benefits or spending in the last 12 months.');
  if (!options.refresh) {
    const saved = await savedCardAdvice(db, prompt, now);
    if (saved) return saved;
  }
  const callsLeft = Math.max(0, AI_DAILY_LIMIT - (await aiCallsInLastDay(db, now)));
  if (callsLeft === 0) {
    throw new Error(`The daily limit of ${AI_DAILY_LIMIT} AI suggestions was reached. Try again tomorrow, or copy the prompt into another AI app.`);
  }
  const text = await ai.suggest(prompt);
  await db.insert(aiSuggestions).values({ topic: CARD_TOPIC, fingerprint: fingerprintOf(prompt), content: text, model: ai.model, createdAt: now });
  return { text, cached: false, createdAt: now, callsLeft: callsLeft - 1 };
}

async function creditCard(db: Db, accountId: number) {
  const [card] = await db.select({ type: accounts.type }).from(accounts).where(eq(accounts.id, accountId));
  if (card?.type !== 'credit_card') throw new Error('That is not a credit card.');
}

/** Which card this is: a product key, `OTHER_CARD` (not listed), or null to let Tally guess again. */
export async function setCardProduct(db: Db, accountId: number, product: string | null) {
  if (product !== null && product !== OTHER_CARD && !(await listCardProducts(db)).info.has(product)) throw new Error('Unknown card.');
  await creditCard(db, accountId);
  await db.update(accounts).set({ cardProduct: product }).where(eq(accounts.id, accountId));
}

/** Whether the household uses one of a card's perks; null forgets the answer. */
export async function setCardPerk(db: Db, accountId: number, benefitKey: string, using: boolean | null, userId: string | null) {
  await creditCard(db, accountId);
  if (using === null) {
    await db.delete(cardPerks).where(and(eq(cardPerks.accountId, accountId), eq(cardPerks.benefitKey, benefitKey)));
    return;
  }
  await db
    .insert(cardPerks)
    .values({ accountId, benefitKey, using, updatedBy: userId, updatedAt: new Date() })
    .onConflictDoUpdate({ target: [cardPerks.accountId, cardPerks.benefitKey], set: { using, updatedBy: userId, updatedAt: new Date() } });
}

/** Where every card warning points. */
export const CARD_WARNINGS_URL = '/accounts/cards';

/** What to watch out for on the household's cards today (the page's list and the daily notices). */
export async function cardWarningsToday(db: Db, today: string): Promise<CardWarning[]> {
  return cardWarnings(await cardReview(db, today), today);
}

/**
 * The daily job's card notices: each warning once per stage, to everyone with Card fees vs. benefits
 * on. Each goes in the in-app list on its own; a phone gets one push for all of a day's new ones.
 */
export async function notifyCardWarnings(db: Db, today: string, send?: Sender) {
  const people = await cardPeople(db);
  if (people.length === 0) return 0;
  const warnings = await cardWarningsToday(db, today);
  if (warnings.length === 0) return 0;
  let added = 0;
  for (const userId of people) {
    const sent = await db
      .select({ tag: notifications.tag })
      .from(notifications)
      .where(and(eq(notifications.userId, userId), inArray(notifications.tag, warnings.map((w) => w.tag))));
    const already = new Set(sent.map((n) => n.tag));
    const fresh = warnings.filter((w) => !already.has(w.tag));
    if (fresh.length === 0) continue;
    await db.insert(notifications).values(fresh.map((w) => ({ userId, title: w.title, body: w.body, url: CARD_WARNINGS_URL, tag: w.tag })));
    added += fresh.length;
    const push =
      fresh.length === 1
        ? { title: fresh[0]!.title, body: fresh[0]!.body }
        : { title: `${fresh.length} things to watch on your cards`, body: fresh.map((w) => w.title).join(' · ') };
    await sendToUser(db, userId, { ...push, url: CARD_WARNINGS_URL, tag: `card-warnings-${today}` }, send);
  }
  return added;
}

/** Everyone with Card fees vs. benefits on. */
/** Everyone with Card fees vs. benefits on. */
export async function cardPeople(db: Db) {
  const people: string[] = [];
  for (const { id } of await db.select({ id: user.id }).from(user)) {
    if ((await getFeatures(db, id)).has('cardReview')) people.push(id);
  }
  return people;
}

/** How often each card in use is looked up again. */
export const RECHECK_DAYS = 30;

/**
 * The daily job's re-check: the household's card checked longest ago, once it's RECHECK_DAYS old
 * and has nothing waiting, is looked up again with Gemini (one card a day, within the shared daily
 * cap). What changed waits for someone to apply it, and everyone with the feature on is told.
 * Returns what happened, for the log. Never throws.
 */
export async function recheckCards(db: Db, research: CardResearchPort | null, today: string, send?: Sender, now = new Date()) {
  try {
    if (!research) return 'no-gemini';
    const people = await cardPeople(db);
    if (people.length === 0) return 'feature-off';
    if ((await aiCallsInLastDay(db, now)) >= AI_DAILY_LIMIT) return 'daily-limit';
    const review = await cardReview(db, today);
    const { info } = await listCardProducts(db);
    const inUse = [...new Set(review.cards.map((c) => c.catalog?.key).filter((k): k is string => Boolean(k)))];
    const due = [];
    for (const key of inUse) {
      const card = info.get(key);
      // Cards on the shared list are kept current there, so Gemini leaves them alone.
      if (card && !card.shared && daysFrom(card.checkedOn, today) >= RECHECK_DAYS && !(await hasPendingUpdate(db, key))) due.push(card);
    }
    const card = due.sort((a, b) => a.checkedOn.localeCompare(b.checkedOn))[0];
    if (!card) return 'nothing-due';
    const result = await lookupCard(db, research, { key: card.key, userId: null, today });
    if (result.status === 'unchanged') return `unchanged:${card.key}`;
    const count = result.changes.length;
    const notice = {
      title: `${card.name}: ${count} benefit change${count === 1 ? '' : 's'} to review`,
      body: `${result.changes
        .slice(0, 3)
        .map((c) => c.label)
        .join(' · ')}${count > 3 ? ' · …' : ''}. Nothing changes in Tally until you apply it.`,
      url: `/accounts/cards/updates/${result.id}`,
      tag: `card-update-${result.id}`,
    };
    for (const userId of people) await notifyUser(db, userId, notice, send);
    return `proposed:${card.key}`;
  } catch (error) {
    // Logged once by the research port, with Gemini's reason; nothing for anyone to do today.
    if (error instanceof SearchRefused) return 'no-search';
    console.error('Card re-check failed', error);
    return 'failed';
  }
}
