/**
 * Looking a card up with Gemini and its Google Search (Card fees vs. benefits): the prompt, and
 * turning the answer into `CardProductData`. Gemini answers in dollars and plain words; Tally turns
 * words into patterns itself (escaped, so a lookup can't write a pattern that hangs the page) and
 * checks every value with `cardProductSchema` before anyone sees it.
 */
import { z } from 'zod';
import { cardProductSchema, keyFrom, type CardProductData } from './card-product-data';

export type ResearchSource = { title: string; url: string };

const toCents = (dollars: number) => Math.round(dollars * 100);
const toDollars = (cents: number) => cents / 100;
const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** Words the bank uses → one case-insensitive pattern that matches any of them. */
export const patternFromWords = (words: string[]) =>
  [...new Set(words.map((w) => w.trim()).filter((w) => w.length >= 2 && w.length <= 60))].slice(0, 10).map(escape).join('|') || undefined;

/** A pattern Tally wrote from words → the words again, so Gemini sees what it gave. */
const wordsFromPattern = (pattern: string | undefined) => (pattern ? pattern.split('|').map((w) => w.replace(/\\(.)/g, '$1')) : undefined);

/**
 * The pattern for these words: Tally's current one when the words are the same as it (a hand-written
 * pattern such as "tsa ?pre" stays as it is), else a new one built from the words.
 */
function patternFor(words: string[] | undefined, current: string | undefined) {
  const fresh = patternFromWords(words ?? []);
  if (current !== undefined && fresh === patternFromWords(wordsFromPattern(current) ?? [])) return current;
  return fresh;
}

const num = z.coerce.number().finite();
const opt = <T extends z.ZodTypeAny>(t: T) => t.nullish().transform((v) => v ?? undefined);

/** Gemini's answer, read leniently: missing optional fields and nulls are fine. */
const aiBenefit = z.object({
  key: opt(z.string()),
  name: z.string(),
  yearlyValueDollars: num,
  maxCountedDollars: opt(num),
  statementCreditWords: opt(z.array(z.string())),
  anniversaryPoints: opt(num),
  leavesNoTransaction: opt(z.boolean()),
  resets: z.string(),
  howToUse: z.string(),
  endsOn: opt(z.string()),
  resetPeriod: opt(z.enum(['anniversary', 'calendar', 'half', 'none'])),
  mustActivate: opt(z.boolean()),
});
const aiCard = z.object({
  name: z.string(),
  issuer: z.string(),
  annualFeeDollars: num,
  nameWords: opt(z.array(z.string())),
  pointValueCents: num,
  pointsLabel: z.string(),
  baseRate: num,
  earn: z
    .array(
      z.object({
        label: z.string(),
        rate: num,
        tallyCategories: opt(z.array(z.string())),
        merchantWords: opt(z.array(z.string())),
        yearlySpendCapDollars: opt(num),
      }),
    )
    .default([]),
  benefits: z.array(aiBenefit).default([]),
  alsoIncluded: z.array(z.string()).default([]),
  announcedChanges: z.array(z.object({ key: opt(z.string()), on: z.string(), what: z.string(), watchOut: z.string() })).default([]),
  officialPages: z.array(z.string()).default([]),
  notes: z.array(z.string()).default([]),
});
type AiCard = z.infer<typeof aiCard>;

/** The card in Gemini's terms, so a re-check starts from what Tally has and keeps its keys. */
function asAiCard(d: CardProductData): AiCard {
  return {
    name: d.name,
    issuer: d.issuer,
    annualFeeDollars: toDollars(d.annualFeeCents),
    nameWords: wordsFromPattern(d.nameMatch),
    pointValueCents: d.pointCents,
    pointsLabel: d.pointsLabel,
    baseRate: d.baseRate,
    earn: d.earn.map((e) => ({
      label: e.label,
      rate: e.rate,
      tallyCategories: e.categories,
      merchantWords: wordsFromPattern(e.text),
      yearlySpendCapDollars: e.capSpendCents === undefined ? undefined : toDollars(e.capSpendCents),
    })),
    benefits: d.benefits.map((b) => ({
      key: b.key,
      name: b.name,
      yearlyValueDollars: toDollars(b.yearlyCents),
      maxCountedDollars: b.capCents === undefined ? undefined : toDollars(b.capCents),
      statementCreditWords: wordsFromPattern(b.match),
      anniversaryPoints: b.anniversaryPoints,
      leavesNoTransaction: b.toggle,
      resets: b.resets,
      howToUse: b.how,
      endsOn: b.until,
      resetPeriod: b.period ?? 'none',
      mustActivate: b.activate,
    })),
    alsoIncluded: d.alsoIncluded,
    announcedChanges: (d.changes ?? []).map((c) => ({ key: c.key, on: c.on, what: c.what, watchOut: c.watchOut })),
    officialPages: d.sources,
    notes: [],
  };
}

const SHAPE = `{
  "name": "Chase Sapphire Reserve",
  "issuer": "Chase",
  "annualFeeDollars": 795,
  "nameWords": ["Sapphire Reserve"],
  "pointValueCents": 1,
  "pointsLabel": "points",
  "baseRate": 1,
  "earn": [{ "label": "Dining", "rate": 3, "tallyCategories": ["Restaurants"], "merchantWords": [], "yearlySpendCapDollars": null }],
  "benefits": [{
    "key": "travel_credit", "name": "$300 travel credit", "yearlyValueDollars": 300, "maxCountedDollars": null,
    "statementCreditWords": ["TRAVEL CREDIT"], "anniversaryPoints": null, "leavesNoTransaction": false,
    "resets": "Each card anniversary", "howToUse": "One or two plain sentences.", "endsOn": null,
    "resetPeriod": "anniversary", "mustActivate": false
  }],
  "alsoIncluded": ["Primary rental car coverage"],
  "announcedChanges": [{ "key": "fee_2027", "on": "2027-06-01", "what": "One sentence.", "watchOut": "One sentence." }],
  "officialPages": ["https://..."],
  "notes": ["Anything you could not confirm from a current source"]
}`;

/**
 * The prompt: look the card up on the web as of `today` and answer with one JSON object. With
 * `current`, it re-checks Tally's copy and keeps what sources don't contradict.
 */
export function buildLookupPrompt(input: { name: string; issuer?: string | null; current?: CardProductData | null; today: string; categories: string[] }) {
  const lines = [
    `Today is ${input.today}. Use Google Search to find what the US credit card "${input.name}"${input.issuer ? ` from ${input.issuer}` : ''} offers right now: its annual fee, every yearly credit and perk with its dollar value, how and when each resets, end dates, whether it must be activated, anniversary points, earning rates and their caps, and any changes the issuer has announced with their dates.`,
    'Prefer the issuer’s own pages, benefit terms and press releases; then well-known reviews from the last 12 months. Ignore anything older unless nothing newer exists.',
    '',
    'Answer with ONE JSON object and nothing else, in exactly this shape (example values):',
    SHAPE,
    '',
    'Rules:',
    '- Dollar amounts are plain numbers (no $). yearlyValueDollars is the value per year if fully used (a $120 credit every 4 years is 30, with maxCountedDollars 120). Monthly credits: 12 × the monthly amount.',
    '- statementCreditWords: the words the bank writes on the statement credit (e.g. "TRAVEL CREDIT"). Leave it empty and set leavesNoTransaction true for perks that never show up as a credit (lounge access, free bags, subscriptions, monthly promos).',
    '- resetPeriod: "anniversary" (each card year), "calendar" (each Jan 1), "half" (Jan–Jun and Jul–Dec), or "none". endsOn and announcedChanges[].on are dates like 2027-12-31.',
    `- tallyCategories: only from this list: ${input.categories.join(', ') || '(none)'}. merchantWords: words in the merchant name (e.g. "Lyft").`,
    '- anniversaryPoints: points or miles posted each card anniversary (yearlyValueDollars = their value).',
    '- Only list announcedChanges that take effect after today.',
    '- Put anything you could not confirm from a current source in notes instead of guessing.',
  ];
  if (input.current) {
    lines.push(
      '',
      'This is what Tally has now. Keep each benefit’s "key", and keep any value no current source contradicts. Change only what current sources show is different, add benefits it is missing (new snake_case keys), and drop benefits the card no longer has.',
      JSON.stringify(asAiCard(input.current), null, 2),
    );
  }
  return lines.join('\n');
}

/** The JSON object in Gemini's answer (it may wrap it in ``` fences or add a sentence). */
function jsonIn(text: string): unknown {
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start < 0 || end <= start) throw new Error('Gemini’s answer had no card in it. Try again.');
  try {
    return JSON.parse(text.slice(start, end + 1));
  } catch {
    throw new Error('Gemini’s answer could not be read. Try again.');
  }
}

const isDate = (s: string | undefined) => (s && /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : undefined);
const isUrl = (s: string) => /^https?:\/\/\S+$/.test(s) && s.length <= 500;

/**
 * Gemini's answer → a card Tally can save, or an error saying what was wrong. `key` is the card's
 * key (kept on a re-check); `categories` limits earning categories to Tally's own.
 */
export function readLookup(
  text: string,
  options: { key: string; today: string; categories: string[]; current?: CardProductData | null; sources?: ResearchSource[] },
): { data: CardProductData; notes: string[] } {
  const parsed = aiCard.safeParse(jsonIn(text));
  if (!parsed.success) throw new Error('Gemini’s answer was missing parts of the card. Try again.');
  const a = parsed.data;
  const known = new Set(options.categories);
  const usedKeys = new Set<string>();
  const benefitKey = (b: { key?: string; name: string }) => {
    let key = keyFrom(b.key || b.name);
    if (key.length < 2) key = `benefit_${usedKeys.size + 1}`;
    while (usedKeys.has(key)) key = `${key.slice(0, 37)}_${usedKeys.size}`;
    usedKeys.add(key);
    return key;
  };
  const issuer = a.issuer.trim() || options.current?.issuer || 'Card issuer';
  const pages = a.officialPages.filter(isUrl);
  const data: CardProductData = {
    key: options.key,
    name: a.name.trim(),
    issuer,
    annualFeeCents: toCents(a.annualFeeDollars),
    // The name words find the card among accounts; without any, only the person's choice picks it.
    nameMatch: patternFor(a.nameWords, options.current?.nameMatch) ?? options.current?.nameMatch ?? escape(a.name.trim()),
    institution: options.current?.institution ?? escape(issuer),
    pointCents: a.pointValueCents,
    pointsLabel: a.pointsLabel.trim() || 'points',
    earn: a.earn
      .filter((e) => e.rate > 0)
      .map((e) => {
        const categories = (e.tallyCategories ?? []).filter((c) => known.has(c));
        const text = patternFor(e.merchantWords, options.current?.earn.find((c) => c.label === e.label.trim())?.text);
        return {
          label: e.label.trim(),
          rate: e.rate,
          ...(categories.length > 0 && { categories }),
          ...(text && { text }),
          ...(e.yearlySpendCapDollars ? { capSpendCents: toCents(e.yearlySpendCapDollars) } : {}),
        };
      })
      // A rule that matches nothing would never count: leave it out.
      .filter((e) => e.categories || e.text),
    baseRate: a.baseRate,
    benefits: a.benefits.map((b) => {
      const key = benefitKey(b);
      const was = options.current?.benefits.find((c) => c.key === key);
      const match = patternFor(b.statementCreditWords, was?.match);
      const points = b.anniversaryPoints ? Math.round(b.anniversaryPoints) : undefined;
      // A monthly credit tracked from the card's charges (bug #31) keeps how Tally tracks it.
      const monthlyUse = points ? undefined : was?.monthlyUse;
      return {
        key,
        name: b.name.trim(),
        yearlyCents: toCents(b.yearlyValueDollars),
        ...(b.maxCountedDollars ? { capCents: toCents(b.maxCountedDollars) } : {}),
        ...(match && !points && { match }),
        ...(points && { anniversaryPoints: points }),
        ...(monthlyUse && { monthlyUse }),
        ...(!points && !monthlyUse && (b.leavesNoTransaction || !match) && { toggle: true }),
        resets: b.resets.trim() || 'Each year',
        how: b.howToUse.trim() || 'See the card’s benefits page.',
        ...(isDate(b.endsOn) && { until: isDate(b.endsOn) }),
        ...(b.resetPeriod && b.resetPeriod !== 'none' && match && { period: b.resetPeriod }),
        ...(b.mustActivate && { activate: true }),
      };
    }),
    alsoIncluded: a.alsoIncluded.map((s) => s.trim()).filter(Boolean).slice(0, 30),
    sources: (pages.length > 0 ? pages : (options.current?.sources ?? [])).slice(0, 10),
    checkedOn: options.today,
    changes: a.announcedChanges
      .filter((c) => isDate(c.on) && c.on > options.today)
      .map((c) => ({ key: (c.key && /^[a-z0-9_-]{2,60}$/.test(c.key) ? c.key : keyFrom(`${c.on}_${c.what}`)).slice(0, 60), on: c.on, what: c.what.trim(), watchOut: c.watchOut.trim() })),
  };
  const checked = cardProductSchema.safeParse(data);
  if (!checked.success) {
    const issue = checked.error.issues[0];
    throw new Error(`Gemini’s answer didn’t pass Tally’s checks (${issue?.path.join('.') || 'card'}: ${issue?.message}). Try again.`);
  }
  return { data: checked.data, notes: a.notes.map((n) => n.trim()).filter(Boolean).slice(0, 20) };
}
