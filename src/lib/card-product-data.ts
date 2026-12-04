/**
 * A card's benefits as plain data (JSON): what each Tally stores in `card_products`, what the edit
 * form sends, and what Gemini's lookup is checked against before anyone sees it. Patterns are text
 * (case-insensitive) instead of RegExp so they can be saved and edited.
 */
import { z } from 'zod';
import type { Benefit, CardChange, CardProduct, EarnRule } from './card-catalog';
import { moneyWhole } from './format';

const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use a date like 2027-12-31');
const cents = (max: number) => z.number().int().min(0).max(max);
/** A pattern Tally matches against transaction text; it has to be a valid regular expression. */
const pattern = z
  .string()
  .trim()
  .min(1)
  .max(200)
  .refine((s) => {
    try {
      new RegExp(s, 'i');
      return true;
    } catch {
      return false;
    }
  }, 'Not a valid pattern');
const words = (max: number) => z.string().trim().min(1).max(max);

export const benefitSchema = z.object({
  key: z.string().regex(/^[a-z0-9_]{2,40}$/, 'Use lowercase letters, digits and _'),
  name: words(120),
  // $5,000 a year is far beyond any real card credit: a bigger number is a typo or a bad lookup.
  yearlyCents: cents(500_000),
  capCents: cents(500_000).optional(),
  match: pattern.optional(),
  monthlyUse: pattern.optional(),
  anniversaryPoints: z.number().int().min(1).max(1_000_000).optional(),
  toggle: z.boolean().optional(),
  resets: words(120),
  how: words(600),
  until: date.optional(),
  period: z.enum(['anniversary', 'calendar', 'half']).optional(),
  activate: z.boolean().optional(),
});

export const earnRuleSchema = z.object({
  label: words(120),
  rate: z.number().min(0).max(30),
  categories: z.array(words(80)).max(20).optional(),
  text: pattern.optional(),
  capSpendCents: cents(100_000_000).optional(),
});

export const cardChangeSchema = z.object({
  key: z.string().regex(/^[a-z0-9_-]{2,60}$/),
  on: date,
  what: words(300),
  watchOut: words(300),
});

export const cardProductSchema = z
  .object({
    key: z.string().regex(/^[a-z0-9_]{2,40}$/, 'Use lowercase letters, digits and _'),
    name: words(80),
    issuer: words(60),
    annualFeeCents: cents(300_000),
    nameMatch: pattern,
    institution: pattern,
    pointCents: z.number().min(0.1).max(10),
    pointsLabel: words(30),
    earn: z.array(earnRuleSchema).max(20),
    baseRate: z.number().min(0).max(10),
    benefits: z.array(benefitSchema).max(40),
    alsoIncluded: z.array(words(200)).max(30),
    sources: z.array(z.string().url().max(500)).max(20),
    checkedOn: date,
    changes: z.array(cardChangeSchema).max(20).optional(),
  })
  .refine((p) => new Set(p.benefits.map((b) => b.key)).size === p.benefits.length, { message: 'Two benefits have the same key', path: ['benefits'] });

export type CardProductData = z.infer<typeof cardProductSchema>;

/** Never matches: what an unreadable stored pattern becomes, so a bad pattern can't break the page. */
const NEVER = /(?!)/;
export function patternOf(text: string | undefined): RegExp | undefined {
  if (text === undefined) return undefined;
  try {
    return new RegExp(text, 'i');
  } catch {
    return NEVER;
  }
}

/** Data → the card Tally tracks with. */
export function fromData(d: CardProductData): CardProduct {
  return {
    ...d,
    nameMatch: patternOf(d.nameMatch)!,
    institution: patternOf(d.institution)!,
    earn: d.earn.map((e): EarnRule => ({ ...e, text: patternOf(e.text) })),
    benefits: d.benefits.map((b): Benefit => ({ ...b, match: patternOf(b.match), monthlyUse: patternOf(b.monthlyUse) })),
    changes: d.changes?.map((c): CardChange => ({ ...c })),
  };
}

const clean = <T extends object>(o: T): T => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as T;

/** The card Tally tracks with → data to save or edit. */
export function toData(p: CardProduct): CardProductData {
  return clean({
    key: p.key,
    name: p.name,
    issuer: p.issuer,
    annualFeeCents: p.annualFeeCents,
    nameMatch: p.nameMatch.source,
    institution: p.institution.source,
    pointCents: p.pointCents,
    pointsLabel: p.pointsLabel,
    earn: p.earn.map((e) => clean({ ...e, text: e.text?.source })),
    baseRate: p.baseRate,
    benefits: p.benefits.map((b) => clean({ ...b, match: b.match?.source, monthlyUse: b.monthlyUse?.source })),
    alsoIncluded: [...p.alsoIncluded],
    sources: [...p.sources],
    checkedOn: p.checkedOn,
    changes: p.changes?.map((c) => ({ ...c })),
  });
}

/** A key from a name: "Chase Freedom Unlimited" → "chase_freedom_unlimited". */
export const keyFrom = (name: string) =>
  name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 40) || 'card';

export type ProductChange = { label: string; before: string | null; after: string | null };

const yesNo = (b: boolean | undefined) => (b ? 'yes' : 'no');
const money = (c: number | undefined) => (c === undefined ? null : moneyWhole(c));

/**
 * What differs between two versions of a card, in words, for the review screen and the
 * notification. Dates checked and sources don't count as changes.
 */
export function productChanges(before: CardProductData | null, after: CardProductData): ProductChange[] {
  const out: ProductChange[] = [];
  const add = (label: string, a: string | null | undefined, b: string | null | undefined) => {
    if ((a ?? null) !== (b ?? null)) out.push({ label, before: a ?? null, after: b ?? null });
  };
  if (!before) {
    out.push({ label: 'New card', before: null, after: `${after.name}: ${moneyWhole(after.annualFeeCents)} fee, ${after.benefits.length} benefits` });
    return out;
  }
  add('Name', before.name, after.name);
  add('Annual fee', money(before.annualFeeCents), money(after.annualFeeCents));
  add(`Value of one ${after.pointsLabel.replace(/s$/, '')}`, `${before.pointCents}¢`, `${after.pointCents}¢`);
  add('Points name', before.pointsLabel, after.pointsLabel);
  add('Base earning rate', `${before.baseRate}×`, `${after.baseRate}×`);

  const was = new Map(before.benefits.map((b) => [b.key, b]));
  const now = new Map(after.benefits.map((b) => [b.key, b]));
  for (const b of after.benefits) {
    const old = was.get(b.key);
    if (!old) {
      add(`New benefit: ${b.name}`, null, `${moneyWhole(b.yearlyCents)} a year · ${b.resets}${b.until ? ` · until ${b.until}` : ''}`);
      continue;
    }
    const n = b.name;
    add(`${n}: name`, old.name, b.name);
    add(`${n}: yearly value`, money(old.yearlyCents), money(b.yearlyCents));
    add(`${n}: most counted`, money(old.capCents), money(b.capCents));
    add(`${n}: anniversary points`, old.anniversaryPoints?.toLocaleString('en-US'), b.anniversaryPoints?.toLocaleString('en-US'));
    add(`${n}: ends`, old.until, b.until);
    add(`${n}: resets`, old.resets, b.resets);
    add(`${n}: reset period`, old.period, b.period);
    add(`${n}: must be turned on`, yesNo(old.activate), yesNo(b.activate));
    add(`${n}: marked by hand`, yesNo(old.toggle), yesNo(b.toggle));
    add(`${n}: found in transactions by`, old.match, b.match);
    add(`${n}: used each month when the card has a charge for`, old.monthlyUse, b.monthlyUse);
    add(`${n}: how to use it`, old.how, b.how);
  }
  for (const b of before.benefits) if (!now.has(b.key)) add(`Removed benefit: ${b.name}`, `${moneyWhole(b.yearlyCents)} a year`, null);

  const earnWas = new Map(before.earn.map((e) => [e.label, e]));
  const earnNow = new Map(after.earn.map((e) => [e.label, e]));
  for (const e of after.earn) {
    const old = earnWas.get(e.label);
    const describe = (r: typeof e) => `${r.rate}×${r.capSpendCents ? ` on the first ${moneyWhole(r.capSpendCents)} a year` : ''}`;
    if (!old) add(`New earning rate: ${e.label}`, null, describe(e));
    else add(`Earning: ${e.label}`, describe(old), describe(e));
  }
  for (const e of before.earn) if (!earnNow.has(e.label)) add(`Removed earning rate: ${e.label}`, `${e.rate}×`, null);

  const changesWas = new Set((before.changes ?? []).map((c) => c.key));
  for (const c of after.changes ?? []) if (!changesWas.has(c.key)) add(`Announced change on ${c.on}`, null, c.what);

  const alsoWas = new Set(before.alsoIncluded);
  const alsoNow = new Set(after.alsoIncluded);
  for (const a of after.alsoIncluded) if (!alsoWas.has(a)) add('Also included', null, a);
  for (const a of before.alsoIncluded) if (!alsoNow.has(a)) add('No longer included', a, null);
  return out;
}
