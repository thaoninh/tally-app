import { parseCsv } from './report-import';

/**
 * Reading a statement downloaded from a card or bank's own site, for accounts Plaid can't connect
 * (American Express, the Amazon Store Card, Target Circle Card…). Takes the CSV most issuers offer
 * ("Download → CSV"), Quicken/Money files (.qfx/.ofx), which also carry the balance, and the PDF
 * statement itself (its text is read on the server once; the PDF is never kept).
 */

export type StatementRow = {
  /** Stable for the same row in any download of the same format: loading it twice adds nothing. */
  key: string;
  date: string;
  description: string;
  /** As the file has it, before any sign flip. */
  rawCents: number;
  category: string;
};

export type Statement = {
  format: 'csv' | 'ofx' | 'pdf';
  rows: StatementRow[];
  unreadable: number;
  /** The balance the file states (OFX only), signed the Tally way: owed is negative. */
  balanceCents: number | null;
  balanceDate: string | null;
  /** Whether charges look positive in this file (Amex and Synchrony CSVs and PDFs write them that way). */
  chargesPositive: boolean;
};

/** "11/03/2026", "11/3/26", "2026-11-03", "20261103" → "2026-11-03". */
export function isoDate(value: string): string | null {
  const v = value.trim();
  let m = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(v);
  if (m) return pad(+m[1]!, +m[2]!, +m[3]!);
  m = /^(\d{1,2})\/(\d{1,2})\/(\d{2}|\d{4})$/.exec(v);
  if (m) return pad(m[3]!.length === 2 ? 2000 + +m[3]! : +m[3]!, +m[1]!, +m[2]!);
  m = /^(\d{4})(\d{2})(\d{2})/.exec(v);
  if (m) return pad(+m[1]!, +m[2]!, +m[3]!);
  return null;
}

function pad(y: number, mo: number, d: number): string | null {
  if (mo < 1 || mo > 12 || d < 1 || d > 31) return null;
  const iso = `${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  return Number.isNaN(Date.parse(`${iso}T00:00:00Z`)) ? null : iso;
}

/** "$1,234.56", "-12.00", "(12.00)", "12.00 CR" → cents, or null. */
export function centsOf(value: string): number | null {
  let v = value.trim();
  if (!v) return null;
  let sign = 1;
  if (/^\(.*\)$/.test(v)) {
    sign = -1;
    v = v.slice(1, -1);
  }
  if (/\s*CR$/i.test(v)) {
    sign = -sign;
    v = v.replace(/\s*CR$/i, '');
  }
  v = v.replace(/[$,\s]/g, '');
  if (!/^[-+]?\d*\.?\d+$/.test(v)) return null;
  return sign * Math.round(Number(v) * 100);
}

const PAYMENT = /payment|thank you|autopay|auto pay|pymt/i;

const norm = (h: string) => h.trim().toLowerCase().replace(/[^a-z]/g, '');

function pick(header: string[], ...names: string[]): number {
  const cols = header.map(norm);
  for (const n of names) {
    const i = cols.indexOf(n);
    if (i >= 0) return i;
  }
  return -1;
}

/** A small, stable fingerprint (FNV-1a) so keys stay short. */
function hash(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(36);
}

function readCsv(text: string): Statement {
  const all = parseCsv(text);
  // Some issuers put a few lines of account details above the table: start at the first row with a date column.
  const start = all.findIndex((r) => r.some((c) => /date/i.test(c)) && r.length >= 3);
  if (start < 0) throw new Error("This doesn't look like a statement: no Date column. Download it as CSV from the card's website.");
  const [header, ...body] = all.slice(start) as [string[], ...string[][]];
  const date = pick(header, 'transactiondate', 'transdate', 'date', 'posteddate', 'postingdate', 'postdate');
  const desc = pick(header, 'description', 'merchant', 'payee', 'name', 'merchantname', 'appearsonyourstatementas', 'memo', 'details');
  const amount = pick(header, 'amount', 'transactionamount', 'amountusd');
  const debit = pick(header, 'debit', 'debits', 'charges', 'charge', 'withdrawal', 'withdrawals');
  const credit = pick(header, 'credit', 'credits', 'payments', 'payment', 'deposit', 'deposits');
  const ref = pick(header, 'reference', 'referencenumber', 'transactionid', 'id');
  const category = pick(header, 'category');
  if (date < 0) throw new Error("This doesn't look like a statement: no Date column.");
  if (amount < 0 && debit < 0 && credit < 0) throw new Error("This doesn't look like a statement: no Amount column.");

  const rows: StatementRow[] = [];
  const seen = new Map<string, number>();
  let unreadable = 0;
  for (const r of body) {
    const d = isoDate(r[date] ?? '');
    let cents: number | null;
    if (amount >= 0) cents = centsOf(r[amount] ?? '');
    else {
      // Separate columns: charges take money off (negative), credits add it.
      const out = debit >= 0 ? centsOf(r[debit] ?? '') : null;
      const inn = credit >= 0 ? centsOf(r[credit] ?? '') : null;
      cents = out === null && inn === null ? null : (inn ?? 0) - Math.abs(out ?? 0);
    }
    if (!d || cents === null) {
      unreadable += 1;
      continue;
    }
    const description = (desc >= 0 ? r[desc] : '')?.replace(/\s+/g, ' ').trim() || 'Transaction';
    const reference = ref >= 0 ? (r[ref] ?? '').replace(/^'+/, '').trim() : '';
    // Identical rows (two coffees the same day) stay apart by how many came before.
    const base = reference ? `ref:${reference}` : `${d}:${cents}:${hash(description.toLowerCase())}`;
    const n = seen.get(base) ?? 0;
    seen.set(base, n + 1);
    rows.push({ key: n ? `${base}#${n}` : base, date: d, description, rawCents: cents, category: category >= 0 ? (r[category] ?? '').trim() : '' });
  }
  return { format: 'csv', rows, unreadable, balanceCents: null, balanceDate: null, chargesPositive: guessChargesPositive(rows, amount < 0) };
}

/**
 * Which way the file writes charges. Payments to the card tell it best (they go the other way);
 * otherwise most rows on a card statement are purchases. Debit/credit columns are already signed.
 */
export function guessChargesPositive(rows: Pick<StatementRow, 'description' | 'rawCents'>[], alreadySigned = false): boolean {
  if (alreadySigned || rows.length === 0) return false;
  const payments = rows.filter((r) => PAYMENT.test(r.description));
  if (payments.length) return payments.filter((r) => r.rawCents < 0).length > payments.length / 2;
  return rows.filter((r) => r.rawCents > 0).length > rows.length / 2;
}

/** OFX/QFX, in its old SGML form or as XML: one <STMTTRN> per transaction, amounts signed (charges negative). */
function readOfx(text: string): Statement {
  const tag = (block: string, name: string) => new RegExp(`<${name}>\\s*([^<\\r\\n]*)`, 'i').exec(block)?.[1]?.trim() ?? '';
  const blocks = text.split(/<STMTTRN>/i).slice(1).map((b) => b.split(/<\/STMTTRN>/i)[0]!);
  if (!blocks.length) throw new Error('No transactions in this file.');
  const rows: StatementRow[] = [];
  let unreadable = 0;
  const seen = new Map<string, number>();
  for (const b of blocks) {
    const d = isoDate(tag(b, 'DTPOSTED'));
    const cents = centsOf(tag(b, 'TRNAMT'));
    if (!d || cents === null) {
      unreadable += 1;
      continue;
    }
    const description = [tag(b, 'NAME'), tag(b, 'MEMO')].filter(Boolean).join(' ').replace(/\s+/g, ' ').trim() || 'Transaction';
    const fitid = tag(b, 'FITID');
    const base = fitid ? `fit:${fitid}` : `${d}:${cents}:${hash(description.toLowerCase())}`;
    const n = seen.get(base) ?? 0;
    seen.set(base, n + 1);
    rows.push({ key: n ? `${base}#${n}` : base, date: d, description, rawCents: cents, category: '' });
  }
  const ledger = /<LEDGERBAL>([\s\S]*?)(<\/LEDGERBAL>|<AVAILBAL>|$)/i.exec(text)?.[1] ?? '';
  const balance = ledger ? centsOf(tag(ledger, 'BALAMT')) : null;
  return {
    format: 'ofx',
    rows,
    unreadable,
    // OFX states what's owed on a card as a negative balance already.
    balanceCents: balance,
    balanceDate: ledger ? isoDate(tag(ledger, 'DTASOF')) : null,
    chargesPositive: false,
  };
}

export function readStatement(text: string): Statement {
  if (!text.trim()) throw new Error('The file is empty.');
  if (/<OFX>|OFXHEADER/i.test(text.slice(0, 2000))) return readOfx(text);
  return readCsv(text);
}

/** The amount Tally stores: negative is money out (a charge), positive is money in (a payment or refund). */
export const signed = (row: Pick<StatementRow, 'rawCents'>, chargesPositive: boolean) => (chargesPositive ? -row.rawCents : row.rawCents);

/* ---------- PDF statements ---------- */

export type TextItem = { str: string; x: number; y: number };

/** A page's text pieces → lines, top to bottom, left to right. Pieces within 2pt of height share a line. */
export function linesFromItems(items: TextItem[]): string[] {
  const rows: { y: number; parts: TextItem[] }[] = [];
  for (const it of items) {
    if (!it.str.trim()) continue;
    const row = rows.find((r) => Math.abs(r.y - it.y) <= 2);
    if (row) row.parts.push(it);
    else rows.push({ y: it.y, parts: [it] });
  }
  // PDF y grows upwards.
  return rows
    .sort((a, b) => b.y - a.y)
    .map((r) =>
      r.parts
        .sort((a, b) => a.x - b.x)
        .map((p) => p.str.trim())
        .join(' ')
        .replace(/\s+/g, ' ')
        .trim(),
    );
}

const ROW_DATE = /^(\d{1,2}\/\d{1,2}(?:\/\d{2,4})?)\*?\s+(?:(\d{1,2}\/\d{1,2}(?:\/\d{2,4})?)\*?\s+)?(.+?)\s+(\(?-?\s?\$?\s?-?[\d,]+\.\d{2}\)?(?:\s?CR)?)$/i;
const NOT_A_ROW = /^(total|new balance|previous balance|minimum payment|payment due|closing date|statement|account|available|credit limit|cash advance limit|interest charge|annual percentage)/i;
const CREDIT_SECTION = /^(payments?( and | & |\/| )?(other )?credits?|payments|credits|other credits)\b/i;
const CHARGE_SECTION = /^(new charges|charges|purchases|transactions|fees|interest charged|purchases and adjustments)\b/i;
const FULL_DATE = /(\d{1,2})\/(\d{1,2})\/(\d{4}|\d{2})/;

/** The statement's closing date, which gives the year for rows written as MM/DD. */
export function closingDate(lines: string[], today: string): string {
  const text = lines.join('\n');
  const labelled = /(?:closing date|statement closing date|statement date|closing)[^\d\n]{0,30}(\d{1,2}\/\d{1,2}\/(?:\d{4}|\d{2}))/i.exec(text);
  const range = /(\d{1,2}\/\d{1,2}\/(?:\d{4}|\d{2}))\s*(?:-|to|through|–)\s*(\d{1,2}\/\d{1,2}\/(?:\d{4}|\d{2}))/i.exec(text);
  return isoDate(labelled?.[1] ?? range?.[2] ?? '') ?? today;
}

function withYear(md: string, closing: string): string | null {
  if (FULL_DATE.test(md)) return isoDate(md);
  const [m, d] = md.split('/').map(Number) as [number, number];
  const cy = Number(closing.slice(0, 4));
  const cm = Number(closing.slice(5, 7));
  // A December row on a January statement belongs to the year before.
  return pad(m > cm + 1 ? cy - 1 : cy, m, d);
}

/**
 * Transaction lines from a card statement's text: a date (and maybe a post date), a description and
 * an amount at the end. Purchases are positive; payments and credits are negative, or sit under a
 * "Payments and Credits" heading. "New Balance" becomes the balance owed.
 */
export function readPdfLines(lines: string[], today: string): Statement {
  const closing = closingDate(lines, today);
  const rows: StatementRow[] = [];
  const seen = new Map<string, number>();
  let section: 'charge' | 'credit' | null = null;
  let unreadable = 0;
  let balanceCents: number | null = null;
  for (const raw of lines) {
    const line = raw.replace(/[⧫♦•]/g, ' ').replace(/\s+/g, ' ').trim();
    const nb = /^new balance[^\d$-]*(-?\$?[\d,]+\.\d{2})/i.exec(line);
    if (nb && balanceCents === null) {
      const owed = centsOf(nb[1]!);
      if (owed !== null) balanceCents = -owed;
    }
    const m = ROW_DATE.exec(line);
    if (!m) {
      if (CREDIT_SECTION.test(line)) section = 'credit';
      else if (CHARGE_SECTION.test(line)) section = 'charge';
      continue;
    }
    const description = m[3]!.trim();
    if (NOT_A_ROW.test(description)) continue;
    const date = withYear(m[1]!, closing);
    let cents = centsOf(m[4]!.replace(/\$\s?-/, '-$').replace(/\s/g, ''));
    if (!date || cents === null) {
      unreadable += 1;
      continue;
    }
    if (section === 'credit' && cents > 0) cents = -cents;
    const base = `${date}:${cents}:${hash(description.toLowerCase())}`;
    const n = seen.get(base) ?? 0;
    seen.set(base, n + 1);
    rows.push({ key: n ? `${base}#${n}` : base, date, description, rawCents: cents, category: '' });
  }
  if (!rows.length) throw new Error("No transactions found in this PDF. If it's a scanned image, download the CSV from the card's website instead.");
  return { format: 'pdf', rows, unreadable, balanceCents, balanceDate: balanceCents === null ? null : closing, chargesPositive: true };
}
