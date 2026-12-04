import { and, asc, between, desc, eq, inArray, isNull, lte, gte, sql } from 'drizzle-orm';
import type { Db } from '@/db';
import { accountLabel, accounts, categories, receiptItems, receipts, transactions, transactionSplits } from '@/db/schema';
import { categoryLabel } from '@/lib/categories';
import { todayIso } from '@/lib/format';
import {
  guessCategoryByWords,
  itemKey,
  parseReceiptText,
  rankMatches,
  splitByCategory,
  type ParsedReceipt,
  type Split,
} from '@/lib/receipt';
import { linesFromItems } from '@/lib/statement-import';
import { geminiConfigured, readReceiptWithGemini } from './ai';

export const MAX_RECEIPT_BYTES = 3_500_000;
/** How long Tally keeps looking for a receipt's charge by itself (bug #23). Cards can take 1–2 days to post. */
export const LOOK_DAYS = 3;
const lookUntilFrom = (now: Date) => new Date(now.getTime() + LOOK_DAYS * 86_400_000);
export const RECEIPT_IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif'] as const;

/** A receipt as read, each line with a suggested category, ready for you to check. */
export type ReceiptDraft = Omit<ParsedReceipt, 'items'> & {
  items: { description: string; amountCents: number; categoryId: number | null }[];
  readBy: 'gemini' | 'ocr' | 'pdf' | 'manual';
  rawText: string | null;
};

const dollars = (n: number) => Math.round(n * 100);

/** Expense categories as "Personal › Groceries"-style labels, for Gemini and the pickers. */
async function expenseCategories(db: Db) {
  const all = await db.select().from(categories).orderBy(asc(categories.sortOrder), asc(categories.id));
  const byId = new Map(all.map((c) => [c.id, c]));
  return all.filter((c) => c.kind === 'expense').map((c) => ({ id: c.id, name: c.name, kind: c.kind, label: categoryLabel(c, byId) }));
}

/**
 * A category for each line: the one you chose for the same item on an earlier receipt, else a
 * guess from its words. Lines that already have one (from Gemini) keep it.
 */
export async function suggestCategories<T extends { description: string; categoryId: number | null }>(db: Db, items: T[]): Promise<T[]> {
  const cats = await expenseCategories(db);
  const valid = new Set(cats.map((c) => c.id));
  const keys = [...new Set(items.map((i) => itemKey(i.description)).filter(Boolean))];
  const learned = new Map<string, number>();
  if (keys.length > 0) {
    const rows = await db
      .select({ description: receiptItems.description, categoryId: receiptItems.categoryId })
      .from(receiptItems)
      .where(sql`${receiptItems.categoryId} is not null`)
      .orderBy(desc(receiptItems.id))
      .limit(5000);
    for (const r of rows) {
      const k = itemKey(r.description);
      if (keys.includes(k) && !learned.has(k) && r.categoryId !== null && valid.has(r.categoryId)) learned.set(k, r.categoryId);
    }
  }
  return items.map((it) => ({
    ...it,
    categoryId:
      it.categoryId !== null && valid.has(it.categoryId)
        ? it.categoryId
        : (learned.get(itemKey(it.description)) ?? guessCategoryByWords(it.description, cats)),
  }));
}

async function pdfText(bytes: Uint8Array): Promise<string> {
  const { getDocumentProxy } = await import('unpdf');
  let pdf: Awaited<ReturnType<typeof getDocumentProxy>>;
  try {
    pdf = await getDocumentProxy(new Uint8Array(bytes));
  } catch {
    throw new Error("This PDF couldn't be read.");
  }
  try {
    const lines: string[] = [];
    for (let p = 1; p <= pdf.numPages; p += 1) {
      const content = await (await pdf.getPage(p)).getTextContent();
      lines.push(
        ...linesFromItems(content.items.flatMap((it) => ('str' in it ? [{ str: it.str, x: it.transform[4] as number, y: it.transform[5] as number }] : []))),
      );
    }
    return lines.join('\n');
  } finally {
    await pdf.cleanup();
  }
}

/** Receipt text (a PDF's, or a photo's read in the browser) into a draft with suggested categories. */
export async function draftFromText(db: Db, text: string, readBy: 'ocr' | 'pdf', today = todayIso()): Promise<ReceiptDraft> {
  const parsed = parseReceiptText(text, today);
  const items = await suggestCategories(db, parsed.items.map((i) => ({ ...i, categoryId: null as number | null })));
  return { ...parsed, items, readBy, rawText: text.slice(0, 20_000) };
}

/**
 * Reads an uploaded receipt once, in memory; the file is never stored. A PDF is read for its
 * text. A photo is read by Gemini when GEMINI_API_KEY is set; otherwise `needsOcr` tells the page
 * to read the text in the browser and send that instead.
 */
export async function readReceiptFile(
  db: Db,
  name: string,
  type: string,
  bytes: Uint8Array,
): Promise<{ needsOcr: true } | { needsOcr: false; draft: ReceiptDraft }> {
  if (bytes.byteLength === 0) throw new Error('The file is empty.');
  if (bytes.byteLength > MAX_RECEIPT_BYTES) throw new Error('That file is too large (3.5 MB at most).');
  const isPdf = type === 'application/pdf' || /\.pdf$/i.test(name) || (bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 && bytes[3] === 0x46);
  if (isPdf) {
    const text = await pdfText(bytes);
    if (!/\d[.,]\d{2}/.test(text)) throw new Error('This PDF has no text to read (it may be a scan). Take a photo of the receipt instead.');
    return { needsOcr: false, draft: await draftFromText(db, text, 'pdf') };
  }
  if (!(RECEIPT_IMAGE_TYPES as readonly string[]).includes(type)) throw new Error('Choose a photo (JPEG, PNG, WebP or HEIC) or a PDF.');
  if (!geminiConfigured()) return { needsOcr: true };
  const cats = await expenseCategories(db);
  const read = await readReceiptWithGemini(bytes, type, cats.map((c) => ({ id: c.id, label: c.label })));
  const items = await suggestCategories(
    db,
    read.items.map((i) => ({ description: i.description.trim().slice(0, 200), amountCents: dollars(i.amount), categoryId: i.categoryId ?? null })),
  );
  const tax = read.tax === null ? 0 : dollars(read.tax);
  const itemsCents = items.reduce((s, i) => s + i.amountCents, 0);
  return {
    needsOcr: false,
    draft: {
      merchant: read.merchant,
      date: read.date && read.date <= todayIso() ? read.date : null,
      items,
      subtotalCents: null,
      taxCents: tax,
      totalCents: read.total === null ? (items.length ? itemsCents + tax : null) : dollars(read.total),
      readBy: 'gemini',
      rawText: null,
    },
  };
}

/**
 * Card and bank charges this receipt could be: the receipt's total (or up to 30% more, for a tip)
 * from 2 days before to 10 days after its date, best first. Without a date, the last 60 days.
 */
export async function receiptMatches(db: Db, receipt: { totalCents: number; date: string | null; merchant: string | null }, today = todayIso()) {
  if (receipt.totalCents <= 0) return [];
  const shift = (iso: string, days: number) => {
    const d = new Date(`${iso}T00:00:00Z`);
    d.setUTCDate(d.getUTCDate() + days);
    return d.toISOString().slice(0, 10);
  };
  const from = receipt.date ? shift(receipt.date, -2) : shift(today, -60);
  const to = receipt.date ? shift(receipt.date, 10) : today;
  const most = Math.floor((receipt.totalCents * 130) / 100) + 1;
  const rows = await db
    .select({
      id: transactions.id,
      date: transactions.date,
      amountCents: transactions.amountCents,
      name: transactions.name,
      merchant: transactions.merchant,
      pending: transactions.pending,
      categoryId: transactions.categoryId,
      accountName: accountLabel,
      accountMask: accounts.mask,
      hasReceipt: sql<boolean>`exists (select 1 from ${receipts} r where r.transaction_id = ${transactions.id})`,
    })
    .from(transactions)
    .innerJoin(accounts, eq(accounts.id, transactions.accountId))
    .where(
      and(
        eq(accounts.hidden, false),
        between(transactions.date, from, to),
        lte(transactions.amountCents, -(receipt.totalCents - 1)),
        gte(transactions.amountCents, -most),
      ),
    );
  return rankMatches(receipt, rows);
}
export type ReceiptMatch = Awaited<ReturnType<typeof receiptMatches>>[number];

export type SaveReceiptInput = {
  transactionId: number | null;
  merchant: string | null;
  date: string | null;
  totalCents: number;
  taxCents: number;
  readBy: ReceiptDraft['readBy'];
  fileName: string | null;
  rawText: string | null;
  items: { description: string; amountCents: number; categoryId: number | null }[];
  userId?: string | null;
};

/**
 * Divides the transaction between the receipt's categories, replacing any earlier split of it,
 * and files the transaction itself under the category with the most money (so lists and filters
 * show something sensible). Other receipts on the same transaction are unlinked.
 */
async function applyToTransaction(tx: Db, receiptId: number, transactionId: number): Promise<Split[]> {
  const [txn] = await tx
    .select({ id: transactions.id, amountCents: transactions.amountCents, categoryId: transactions.categoryId })
    .from(transactions)
    .where(eq(transactions.id, transactionId));
  if (!txn) throw new Error('That transaction is gone. Pick another.');
  const items = await tx
    .select({ amountCents: receiptItems.amountCents, categoryId: receiptItems.categoryId })
    .from(receiptItems)
    .where(eq(receiptItems.receiptId, receiptId))
    .orderBy(asc(receiptItems.sortOrder), asc(receiptItems.id));
  const splits = splitByCategory(txn.amountCents, items, txn.categoryId);
  await tx.delete(transactionSplits).where(eq(transactionSplits.transactionId, transactionId));
  await tx
    .update(receipts)
    .set({ transactionId: null, matchStatus: null, lookUntil: null })
    .where(and(eq(receipts.transactionId, transactionId), sql`${receipts.id} <> ${receiptId}`));
  await tx.update(receipts).set({ transactionId, matchStatus: 'matched', lookUntil: null }).where(eq(receipts.id, receiptId));
  // One category: no need to split, just file the transaction there.
  if (splits.length > 1) {
    await tx.insert(transactionSplits).values(splits.map((s) => ({ transactionId, receiptId, categoryId: s.categoryId, amountCents: s.amountCents })));
  }
  const main = [...splits].sort((a, b) => Math.abs(b.amountCents) - Math.abs(a.amountCents))[0];
  if (main && main.categoryId !== null) {
    await tx.update(transactions).set({ categoryId: main.categoryId, categorizedBy: 'user' }).where(eq(transactions.id, transactionId));
  }
  return splits;
}

/**
 * Saves a checked receipt and, when a transaction was picked, splits that transaction by it.
 * Without one, Tally keeps looking for the charge by itself for LOOK_DAYS (see lookForCharges).
 */
export async function saveReceipt(db: Db, input: SaveReceiptInput, now = new Date()): Promise<{ receiptId: number; splits: Split[] }> {
  if (input.items.length === 0) throw new Error('Add at least one item.');
  return db.transaction(async (raw) => {
    const tx = raw as unknown as Db;
    const [row] = await tx
      .insert(receipts)
      .values({
        transactionId: null,
        merchant: input.merchant,
        date: input.date,
        totalCents: input.totalCents,
        taxCents: input.taxCents,
        readBy: input.readBy,
        fileName: input.fileName,
        rawText: input.rawText,
        userId: input.userId ?? null,
        matchStatus: input.transactionId === null ? 'looking' : null,
        lookUntil: input.transactionId === null ? lookUntilFrom(now) : null,
      })
      .returning({ id: receipts.id });
    const receiptId = row!.id;
    await tx.insert(receiptItems).values(
      input.items.map((it, i) => ({ receiptId, description: it.description, amountCents: it.amountCents, categoryId: it.categoryId, sortOrder: i })),
    );
    const splits = input.transactionId === null ? [] : await applyToTransaction(tx, receiptId, input.transactionId);
    return { receiptId, splits };
  });
}

/** Links a saved receipt to a transaction (for one saved before its charge showed up). */
export async function matchReceipt(db: Db, receiptId: number, transactionId: number): Promise<Split[]> {
  return db.transaction(async (raw) => applyToTransaction(raw as unknown as Db, receiptId, transactionId));
}

/** Deletes a receipt; the transaction's split by it goes too, and the transaction counts whole again. */
export async function deleteReceipt(db: Db, receiptId: number): Promise<void> {
  await db.delete(receipts).where(eq(receipts.id, receiptId));
}

/** Removes a transaction's split (when you file it under one category again). Its receipts stay, unlinked. */
export async function clearSplits(db: Db, transactionId: number): Promise<void> {
  await db.delete(transactionSplits).where(eq(transactionSplits.transactionId, transactionId));
  await db.update(receipts).set({ transactionId: null, matchStatus: null, lookUntil: null }).where(eq(receipts.transactionId, transactionId));
}

/** Starts looking for a receipt's charge again, for another LOOK_DAYS. */
export async function keepLooking(db: Db, receiptId: number, now = new Date()): Promise<void> {
  await db
    .update(receipts)
    .set({ matchStatus: 'looking', lookUntil: lookUntilFrom(now) })
    .where(and(eq(receipts.id, receiptId), isNull(receipts.transactionId)));
}

/** The one charge a receipt clearly belongs to, or null while it's missing or there's a tie. */
export function clearWinner<T extends { score: number; hasReceipt: boolean }>(matches: T[]): T | null {
  const free = matches.filter((m) => !m.hasReceipt);
  const [best, next] = free;
  if (!best || best.score < 2.5) return null;
  if (next && best.score - next.score < 0.5) return null;
  return best;
}

export type LookResult = {
  matched: { receiptId: number; userId: string | null; merchant: string | null; totalCents: number; transactionId: number; splits: Split[] }[];
  gaveUp: { receiptId: number; userId: string | null; merchant: string | null; totalCents: number }[];
};

/**
 * Bug #23: a receipt is often scanned before its charge posts. After each refresh (and the daily
 * cron) Tally looks again for every receipt still waiting, matches the ones whose charge is now
 * clearly there, and gives up on those still missing after LOOK_DAYS (you can match those by hand).
 * A receipt whose charge Plaid replaced (pending → posted) goes back to looking.
 */
export async function lookForCharges(db: Db, now = new Date(), today = todayIso()): Promise<LookResult> {
  // Matched, but the transaction is gone (Plaid swaps a pending charge for the posted one).
  await db
    .update(receipts)
    .set({ matchStatus: 'looking', lookUntil: lookUntilFrom(now) })
    .where(and(eq(receipts.matchStatus, 'matched'), isNull(receipts.transactionId)));
  const waiting = await db
    .select({
      id: receipts.id,
      userId: receipts.userId,
      merchant: receipts.merchant,
      date: receipts.date,
      totalCents: receipts.totalCents,
      lookUntil: receipts.lookUntil,
    })
    .from(receipts)
    .where(and(eq(receipts.matchStatus, 'looking'), isNull(receipts.transactionId)))
    .orderBy(asc(receipts.id));
  const out: LookResult = { matched: [], gaveUp: [] };
  for (const r of waiting) {
    const winner = clearWinner(await receiptMatches(db, r, today));
    if (winner) {
      const splits = await matchReceipt(db, r.id, winner.id);
      out.matched.push({ receiptId: r.id, userId: r.userId, merchant: r.merchant, totalCents: r.totalCents, transactionId: winner.id, splits });
    } else if (!r.lookUntil || r.lookUntil <= now) {
      await db.update(receipts).set({ matchStatus: 'not_found', lookUntil: null }).where(eq(receipts.id, r.id));
      out.gaveUp.push({ receiptId: r.id, userId: r.userId, merchant: r.merchant, totalCents: r.totalCents });
    }
  }
  return out;
}

/** Saved receipts, newest first, with their items and the transaction each one is matched to. */
export async function listReceipts(db: Db, limit = 100) {
  const rows = await db
    .select({
      id: receipts.id,
      merchant: receipts.merchant,
      date: receipts.date,
      totalCents: receipts.totalCents,
      taxCents: receipts.taxCents,
      readBy: receipts.readBy,
      transactionId: receipts.transactionId,
      matchStatus: receipts.matchStatus,
      lookUntil: receipts.lookUntil,
      createdAt: receipts.createdAt,
      txnDate: transactions.date,
      txnAmountCents: transactions.amountCents,
      txnName: sql<string | null>`coalesce(${transactions.merchant}, ${transactions.name})`,
    })
    .from(receipts)
    .leftJoin(transactions, eq(transactions.id, receipts.transactionId))
    .orderBy(desc(receipts.createdAt), desc(receipts.id))
    .limit(limit);
  const ids = rows.map((r) => r.id);
  const items = ids.length
    ? await db.select().from(receiptItems).where(inArray(receiptItems.receiptId, ids)).orderBy(asc(receiptItems.sortOrder), asc(receiptItems.id))
    : [];
  return rows.map((r) => ({ ...r, items: items.filter((i) => i.receiptId === r.id) }));
}
export type ReceiptRow = Awaited<ReturnType<typeof listReceipts>>[number];

/** How each transaction is divided, for the transactions given. */
export async function splitsFor(db: Db, transactionIds: number[]) {
  if (transactionIds.length === 0) return new Map<number, { categoryId: number | null; amountCents: number; receiptId: number | null }[]>();
  const rows = await db
    .select({
      transactionId: transactionSplits.transactionId,
      categoryId: transactionSplits.categoryId,
      amountCents: transactionSplits.amountCents,
      receiptId: transactionSplits.receiptId,
    })
    .from(transactionSplits)
    .where(inArray(transactionSplits.transactionId, transactionIds))
    .orderBy(asc(transactionSplits.id));
  const out = new Map<number, { categoryId: number | null; amountCents: number; receiptId: number | null }[]>();
  for (const r of rows) out.set(r.transactionId, [...(out.get(r.transactionId) ?? []), r]);
  return out;
}

/** One transaction, for opening the receipt page from it. */
export async function transactionForReceipt(db: Db, transactionId: number) {
  const [row] = await db
    .select({
      id: transactions.id,
      date: transactions.date,
      amountCents: transactions.amountCents,
      name: transactions.name,
      merchant: transactions.merchant,
      pending: transactions.pending,
      categoryId: transactions.categoryId,
      accountName: accountLabel,
      accountMask: accounts.mask,
    })
    .from(transactions)
    .innerJoin(accounts, eq(accounts.id, transactions.accountId))
    .where(eq(transactions.id, transactionId));
  return row ?? null;
}
