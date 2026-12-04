/**
 * Receipts (bug #17): reading a receipt's lines, finding the card transaction it belongs to, and
 * dividing that transaction between categories by what was bought. Pure functions, no database.
 * Money is integer cents throughout.
 */

export type ReceiptLine = {
  description: string;
  /** Positive for something bought, negative for a discount or coupon. */
  amountCents: number;
};

export type ParsedReceipt = {
  merchant: string | null;
  /** YYYY-MM-DD, when the receipt shows a date. */
  date: string | null;
  items: ReceiptLine[];
  subtotalCents: number | null;
  taxCents: number;
  /** What was paid, positive. Null when no total could be found or worked out. */
  totalCents: number | null;
};

const AMOUNT_AT_END = /(-)?\s*\$?\s*(\d{1,3}(?:,\d{3})+|\d+)\s?[.,]\s?(\d{2})\s*(-)?\s*(?:[A-Za-z]{1,2}|\*)?\s*$/;
const SUBTOTAL = /SUB\s*-?\s*TOTAL/i;
const TAX = /\b(SALES\s+)?TAX\b|\bHST\b|\bGST\b|\bVAT\b/i;
const TOTAL = /\bTOTAL\b|AMOUNT\s+DUE|BALANCE\s+DUE|\bAMT\s+DUE/i;
/** Lines after the items that repeat or describe the payment, never something bought. */
const NOT_AN_ITEM =
  /\b(CHANGE|CASH|VISA|MASTERCARD|MASTER CARD|AMEX|DISCOVER|DEBIT|CREDIT|TEND(ER(ED)?)?|PAYMENT|PAID|AUTH|APPROV|BALANCE|YOU SAVED|TOTAL SAVINGS|POINTS|REWARDS|ITEMS? SOLD|NUMBER OF ITEMS|ACCOUNT|CARD #|REF #|TRANS(ACTION)? #)\b/i;
const DISCOUNT = /COUPON|DISCOUNT|INSTANT SAVINGS|\bPROMO\b|\bMARKDOWN\b/i;

function centsOf(m: RegExpMatchArray): number {
  const whole = Number(m[2]!.replace(/,/g, ''));
  const cents = whole * 100 + Number(m[3]);
  return m[1] || m[4] ? -cents : cents;
}

const pad = (n: number) => String(n).padStart(2, '0');

/** The first plausible date on the receipt, read as US month/day. Never later than tomorrow. */
export function receiptDate(text: string, today: string): string | null {
  const tomorrow = new Date(`${today}T00:00:00Z`);
  tomorrow.setUTCDate(tomorrow.getUTCDate() + 1);
  const latest = tomorrow.toISOString().slice(0, 10);
  const candidates: [number, number, number][] = [];
  for (const m of text.matchAll(/\b(20\d{2})[-/.](\d{1,2})[-/.](\d{1,2})\b/g)) candidates.push([Number(m[1]), Number(m[2]), Number(m[3])]);
  for (const m of text.matchAll(/\b(\d{1,2})[-/.](\d{1,2})[-/.](\d{4}|\d{2})\b/g)) {
    const y = Number(m[3]);
    candidates.push([y < 100 ? 2000 + y : y, Number(m[1]), Number(m[2])]);
  }
  for (const [y, mo, d] of candidates) {
    if (mo < 1 || mo > 12 || d < 1 || d > 31 || y < 2000) continue;
    const iso = `${y}-${pad(mo)}-${pad(d)}`;
    const check = new Date(`${iso}T00:00:00Z`);
    if (check.getUTCMonth() + 1 !== mo) continue; // 02/31 and the like
    if (iso > latest) continue;
    return iso;
  }
  return null;
}

/** A label without item codes and stray punctuation: "012345678901 BANANAS" → "BANANAS". */
function cleanLabel(label: string): string {
  return label
    .replace(/^\s*\d{4,}\s+/, '')
    .replace(/\s+\d{6,}\s*$/, '')
    .replace(/[|_*]+/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

/**
 * Reads receipt text (from a PDF, or from a photo through text recognition) into its lines,
 * tax and total. Best effort: what it finds is shown for you to check and fix before saving.
 */
export function parseReceiptText(text: string, today: string): ParsedReceipt {
  const lines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  const items: ReceiptLine[] = [];
  let subtotal: number | null = null;
  let tax = 0;
  let total: number | null = null;
  let merchant: string | null = null;

  for (const [i, line] of lines.entries()) {
    const m = line.match(AMOUNT_AT_END);
    if (!m) {
      if (merchant === null && i < 6 && (line.match(/[A-Za-z]/g)?.length ?? 0) >= 3 && !/\d{3}/.test(line)) merchant = line;
      continue;
    }
    const label = cleanLabel(line.slice(0, m.index));
    const cents = centsOf(m);
    if (SUBTOTAL.test(label)) {
      subtotal ??= Math.abs(cents);
      continue;
    }
    if (TAX.test(label) && !/TAXABLE/i.test(label)) {
      if (total === null) tax += cents;
      continue;
    }
    if (TOTAL.test(label) && !/SAVINGS|SAVED|ITEMS/i.test(label)) {
      // The first total is what was charged; later ones repeat it for the payment.
      total ??= Math.abs(cents);
      continue;
    }
    if (total !== null) continue; // Payment and change lines follow the total.
    if (NOT_AN_ITEM.test(label)) continue;
    if ((label.match(/[A-Za-z]/g)?.length ?? 0) < 2) continue;
    items.push({ description: label, amountCents: DISCOUNT.test(label) && cents > 0 ? -cents : cents });
  }

  const itemsCents = items.reduce((s, it) => s + it.amountCents, 0);
  if (total === null) {
    if (subtotal !== null) total = subtotal + tax;
    else if (items.length > 0) total = itemsCents + tax;
  }
  return { merchant, date: receiptDate(text, today), items, subtotalCents: subtotal, taxCents: tax, totalCents: total };
}

/* ---------- Matching a receipt to a transaction ---------- */

export type MatchableTxn = { id: number; date: string; amountCents: number; name: string; merchant: string | null };

const daysBetween = (from: string, to: string) =>
  Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);

/** Words that say which store it was: "TARGET T-1234" → ["target"]. */
export function merchantWords(text: string | null): string[] {
  return (text ?? '')
    .toLowerCase()
    .replace(/[^a-z\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 3 && !['the', 'and', 'inc', 'llc', 'store', 'www', 'com', 'purchase', 'pos', 'debit', 'card'].includes(w));
}

/**
 * How well a card transaction fits a receipt, or null when it can't be the one. The charge must
 * equal the receipt's total (to the cent, give or take 1¢) or be up to 30% more for a tip added
 * after; it must post from 2 days before to 10 days after the receipt's date; the store's name
 * on both adds to the score.
 */
export function matchScore(receipt: { totalCents: number; date: string | null; merchant: string | null }, txn: MatchableTxn): number | null {
  if (txn.amountCents >= 0 || receipt.totalCents <= 0) return null;
  const charged = -txn.amountCents;
  const over = charged - receipt.totalCents;
  let amount: number;
  if (Math.abs(over) <= 1) amount = 2;
  else if (over > 0 && over * 100 <= receipt.totalCents * 30) amount = 1 - over / receipt.totalCents;
  else return null;
  let date = 0.3;
  if (receipt.date) {
    const d = daysBetween(receipt.date, txn.date);
    if (d < -2 || d > 10) return null;
    date = 1 - Math.abs(d) / 11;
  }
  const words = new Set(merchantWords(receipt.merchant));
  const theirs = merchantWords(`${txn.merchant ?? ''} ${txn.name}`);
  const name = words.size > 0 && theirs.some((w) => words.has(w)) ? 1 : 0;
  return Math.round((amount + date + name) * 1000) / 1000;
}

/** Candidates best first, at most `limit`. */
export function rankMatches<T extends MatchableTxn>(
  receipt: { totalCents: number; date: string | null; merchant: string | null },
  txns: T[],
  limit = 5,
): (T & { score: number })[] {
  return txns
    .flatMap((t) => {
      const score = matchScore(receipt, t);
      return score === null ? [] : [{ ...t, score }];
    })
    .sort((a, b) => b.score - a.score || a.id - b.id)
    .slice(0, limit);
}

/* ---------- Splitting a transaction by category ---------- */

export type Split = { categoryId: number | null; amountCents: number };

/**
 * Divides a transaction's amount between the categories of the receipt's items, in proportion to
 * what was bought in each. Tax, tip and anything else between the items and the charge are spread
 * the same way, so the parts always add up to the transaction exactly (largest remainder for the
 * leftover cents). An item with no category goes to `fallbackCategoryId`.
 */
export function splitByCategory(
  transactionCents: number,
  items: { amountCents: number; categoryId: number | null }[],
  fallbackCategoryId: number | null,
): Split[] {
  const groups = new Map<number | null, number>();
  for (const it of items) {
    const key = it.categoryId ?? fallbackCategoryId;
    groups.set(key, (groups.get(key) ?? 0) + it.amountCents);
  }
  const entries = [...groups.entries()].filter(([, c]) => c !== 0);
  const itemsTotal = entries.reduce((s, [, c]) => s + c, 0);
  if (itemsTotal <= 0) throw new Error('The items need to add up to more than $0.');
  const sign = transactionCents < 0 ? -1n : 1n;
  const whole = BigInt(Math.abs(transactionCents));
  const total = BigInt(itemsTotal);
  const parts = entries.map(([categoryId, c], index) => {
    const exact = whole * BigInt(c);
    return { categoryId, index, cents: exact / total, remainder: exact % total };
  });
  let left = whole - parts.reduce((s, p) => s + p.cents, 0n);
  // Hand the spare cents to the largest remainders. A category holding only discounts truncates
  // toward zero, which can overshoot instead; then take cents back from the smallest remainders.
  const byRemainder = [...parts].sort((a, b) => (b.remainder > a.remainder ? 1 : b.remainder < a.remainder ? -1 : a.index - b.index));
  for (let i = 0; left > 0n; i = (i + 1) % byRemainder.length, left -= 1n) byRemainder[i]!.cents += 1n;
  for (let i = byRemainder.length - 1; left < 0n; i = (i - 1 + byRemainder.length) % byRemainder.length, left += 1n) byRemainder[i]!.cents -= 1n;
  return parts
    .map((p) => ({ categoryId: p.categoryId, amountCents: Number(p.cents * sign) }))
    .filter((p) => p.amountCents !== 0);
}

/**
 * What a transaction counts as in reports: its saved parts, plus whatever they don't cover (if
 * the bank later changed the amount, for example a tip added) under the transaction's own
 * category. With no parts, the whole transaction.
 */
export function countedParts(
  transaction: { amountCents: number; categoryId: number | null },
  splits: { id: number; categoryId: number | null; amountCents: number }[],
): { splitId: number | null; categoryId: number | null; amountCents: number }[] {
  if (splits.length === 0) return [{ splitId: null, categoryId: transaction.categoryId, amountCents: transaction.amountCents }];
  const parts = splits.map((s) => ({ splitId: s.id as number | null, categoryId: s.categoryId, amountCents: s.amountCents }));
  const rest = transaction.amountCents - splits.reduce((sum, s) => sum + s.amountCents, 0);
  if (rest !== 0) parts.push({ splitId: null, categoryId: transaction.categoryId, amountCents: rest });
  return parts;
}

/* ---------- Guessing an item's category ---------- */

/** "Org. Bananas 2.5 lb" → "org bananas lb": how an item is remembered between receipts. */
export function itemKey(description: string): string {
  return description
    .toLowerCase()
    .replace(/[^a-z\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

const GROCERY_WORDS =
  /\b(produce|banana|bananas|apple|apples|milk|eggs?|bread|cheese|yogurt|butter|chicken|beef|pork|salmon|fish|rice|pasta|cereal|fruit|veg|vegetables?|lettuce|tomato(es)?|onions?|potato(es)?|berries|strawberr|avocado|organic|grocery|deli|bakery|meat|juice|coffee beans|snacks?|chips|cookies|frozen|cream|flour|sugar|oil|sauce|soup|water)\b/;
const SHOPPING_WORDS =
  /\b(shirt|pants|jeans|dress|socks|shoes|apparel|clothing|toy|toys|game|decor|candle|pillow|blanket|towel|towels|kitchen|cookware|lamp|electronics|cable|charger|headphones|book|books|garden|tool|tools|hardware|furniture|bedding|bath|storage|cosmetic|makeup|beauty)\b/;
const HEALTH_WORDS = /\b(pharmacy|rx|vitamin|vitamins|medicine|tylenol|advil|ibuprofen|bandage|first aid)\b/;

/**
 * A first guess from the item's words, by the names of the starter categories (Groceries,
 * Shopping, Health). Returns null when nothing fits; you choose then.
 */
export function guessCategoryByWords(description: string, categories: { id: number; name: string; kind: string }[]): number | null {
  const words = itemKey(description);
  const byName = (name: string) => categories.find((c) => c.kind === 'expense' && c.name.toLowerCase() === name)?.id ?? null;
  if (HEALTH_WORDS.test(words)) return byName('health');
  if (GROCERY_WORDS.test(words)) return byName('groceries');
  if (SHOPPING_WORDS.test(words)) return byName('shopping');
  return null;
}
