import { dollars } from './advice';
import { CARD_PRODUCTS, cardProductFor, type Benefit, type CardChange, type CardProduct } from './card-catalog';
import type { ReportTxn } from './report';

/**
 * Card fees vs. benefits (bug #34): for each credit card, the annual fee it charged over the last 12
 * months next to the benefits it paid back (statement credits, points redemptions, cash back, sign-up
 * bonuses), and whether the fee was covered. Built from the same counted rows as Cash flow, so the
 * benefits here add up to the "Card benefits" income there.
 */

/** A card's yearly fee, as banks write it: "ANNUAL FEE", "Annual Membership Fee", "CAPITAL ONE MEMBER FEE". */
const ANNUAL_FEE = /annual\s+(membership\s+)?fee|membership\s+fee|annual\s+card\s+fee|card\s*member(ship)?\s+fee|\bmember\s+fee|\bcard fee\b|renewal fee/i;
/** A late fee, interest or foreign transaction fee is not the price of the card's benefits. */
const NOT_ANNUAL = /late|interest|foreign|cash advance|returned|overlimit|over limit|balance transfer/i;

export function isAnnualFee(text: string): boolean {
  return ANNUAL_FEE.test(text) && !NOT_ANNUAL.test(text);
}

export type CardVerdict = 'no_fee' | 'covered' | 'partly' | 'not_covered';

export const VERDICT_LABELS: Record<CardVerdict, string> = {
  no_fee: 'No fee seen',
  covered: 'Fee covered',
  partly: 'Partly covered',
  not_covered: 'Not covered',
};

/** Covered when benefits reach the fee; partly when they reach at least half of it. */
export function verdictOf(feeCents: number, benefitsCents: number): CardVerdict {
  if (feeCents <= 0) return 'no_fee';
  if (benefitsCents >= feeCents) return 'covered';
  if (benefitsCents * 2 >= feeCents) return 'partly';
  return 'not_covered';
}

export type CardInfo = { id: number; name: string; institutionName: string | null; cardProduct?: string | null };

/** Whether the household uses a card perk that leaves no transaction: true, false, or not said yet. */
export type PerkChoice = (accountId: number, benefitKey: string) => boolean | null;

export type BenefitStatus = 'used' | 'partly' | 'using' | 'expected' | 'unused' | 'off';

export type BenefitLine = {
  key: string;
  name: string;
  status: BenefitStatus;
  /** What it counts for in the last 12 months. */
  valueCents: number;
  /** What it's worth a year if fully used. */
  faceCents: number;
  /** Credits found in the transactions for it. */
  matchedCents: number;
  toggle: boolean;
  using: boolean | null;
  resets: string;
  how: string;
  until: string | null;
  /** When an unused credit is lost (`Benefit.period`). */
  period: Benefit['period'] | null;
  /** Has to be turned on with the bank first. */
  activate: boolean;
  /** The latest credit found for it, so a warning can tell whether it was used since it last reset. */
  lastMatchedDate: string | null;
  /**
   * For a monthly credit used at checkout (`Benefit.monthlyUse`): the last 12 calendar months, oldest
   * first, each `YYYY-MM` with whether the card shows it was used then. Null for other benefits.
   */
  months: { month: string; used: boolean }[] | null;
};

/** The 12 calendar months ending with the month of `to`, oldest first ("2026-01" … "2026-12"). */
export function lastTwelveMonths(to: string): string[] {
  let y = Number(to.slice(0, 4));
  let m = Number(to.slice(5, 7));
  const out: string[] = [];
  for (let i = 0; i < 12; i++) {
    out.unshift(`${y}-${String(m).padStart(2, '0')}`);
    m -= 1;
    if (m === 0) {
      m = 12;
      y -= 1;
    }
  }
  return out;
}

export type RewardLine = { label: string; rate: number; spendCents: number; points: number };

export type CardCatalog = {
  key: string;
  name: string;
  guessed: boolean;
  checkedOn: string;
  sources: string[];
  pointsLabel: string;
  pointCents: number;
  issuer: string;
  /** The fee Tally's list says the card charges, to notice when the bank charged a different one. */
  annualFeeCents: number;
  /** Changes the issuer announced (`CardProduct.changes`). */
  changes: CardChange[];
  benefits: BenefitLine[];
  alsoIncluded: string[];
  /** Points or miles earned on the card's spending, estimated from its earning rates. */
  rewards: { points: number; cents: number; lines: RewardLine[] };
  /** Card-benefit credits on the card that aren't one of its listed benefits (counted). */
  otherCreditsCents: number;
  /** Points or cash back already cashed in (the same rewards as `rewards`, so not counted again). */
  redeemedCents: number;
  /** Face value of benefits not (fully) used in the last 12 months. */
  leftCents: number;
};
export type NamedCents = { name: string; cents: number };
export type CreditLine = { name: string; cents: number; count: number };

export type CardReview = {
  accountId: number;
  name: string;
  institutionName: string | null;
  /** Annual fees charged in the window, less any fee refunded. */
  feeCents: number;
  /** The latest fee's date, so the next one can be expected about a year later. */
  lastFeeDate: string | null;
  /** Card benefits paid to this card in the window. */
  benefitsCents: number;
  /** Benefits by type (Statement credit, Points redemption, ...), largest first. */
  benefitTypes: NamedCents[];
  /** Each kind of credit by its description ("Uber Cash", "Saks credit"), largest first. */
  credits: CreditLine[];
  /** Benefits minus fees: positive means the card paid for itself. */
  netCents: number;
  /** Benefits as a share of the fee, in whole percent; null with no fee. */
  coveredPercent: number | null;
  verdict: CardVerdict;
  /** What was bought on the card (fees left out), and on what. */
  spendingCents: number;
  spendingCategories: NamedCents[];
  /**
   * What the card was worth: for a card Tally knows (`catalog`), its benefits used, perks you use,
   * anniversary points and rewards earned; otherwise the card benefits paid to it. Net and verdict use it.
   */
  valueCents: number;
  /** The card's product and each of its benefits, when Tally knows the card. */
  catalog: CardCatalog | null;
};

export type CardsReview = {
  from: string;
  to: string;
  cards: CardReview[];
  /** Card benefits that landed in another account (cash back deposited to checking, say). */
  elsewhereCents: number;
  /** Across the cards that charged a fee: `benefitsCents` is what they were worth (`valueCents`). */
  totals: { feeCents: number; benefitsCents: number; netCents: number };
};

const sortDown = <T extends { cents: number }>(list: T[]) => list.sort((a, b) => b.cents - a.cents);

function addTo(map: Map<string, NamedCents>, name: string, cents: number) {
  const entry = map.get(name);
  if (entry) entry.cents += cents;
  else map.set(name, { name, cents });
}

/**
 * Reviews every card from the counted rows of the window. `categoryName` names a category id
 * (null = uncategorized). A row that reads as an annual fee counts toward the fee, whatever its
 * category, and a refunded fee (money in) takes it back off.
 */
export function reviewCards(
  cards: CardInfo[],
  rows: ReportTxn[],
  categoryName: (id: number | null) => string,
  window: { from: string; to: string },
  perkChoice: PerkChoice = () => null,
  /** The household's card list (src/server/card-products.ts); the bundled one in tests. */
  products: CardProduct[] = CARD_PRODUCTS,
): CardsReview {
  const ids = new Set(cards.map((c) => c.id));
  const rowsByCard = new Map<number, ReportTxn[]>(cards.map((c) => [c.id, []]));
  type Work = { fee: number; lastFee: string | null; benefits: number; types: Map<string, NamedCents>; credits: Map<string, CreditLine>; spending: number; categories: Map<string, NamedCents> };
  const work = new Map<number, Work>(
    cards.map((c) => [c.id, { fee: 0, lastFee: null, benefits: 0, types: new Map(), credits: new Map(), spending: 0, categories: new Map() }]),
  );
  let elsewhere = 0;

  for (const r of rows) {
    const text = `${r.merchant} ${r.description}`;
    const onCard = ids.has(r.accountId) ? work.get(r.accountId)! : null;
    if (onCard) rowsByCard.get(r.accountId)!.push(r);
    if (onCard && isAnnualFee(text)) {
      // Spending is positive (a refund negative); income is money in, so a refunded fee.
      onCard.fee += r.kind === 'expense' ? r.cents : -r.cents;
      if (r.kind === 'expense' && r.cents > 0 && (!onCard.lastFee || r.date > onCard.lastFee)) onCard.lastFee = r.date;
      continue;
    }
    if (r.kind === 'income' && r.area === 'card_benefit') {
      if (!onCard) {
        elsewhere += r.cents;
        continue;
      }
      onCard.benefits += r.cents;
      addTo(onCard.types, categoryName(r.categoryId), r.cents);
      const label = (r.merchant || r.description).trim() || 'Credit';
      const line = onCard.credits.get(label);
      if (line) {
        line.cents += r.cents;
        line.count += 1;
      } else onCard.credits.set(label, { name: label, cents: r.cents, count: 1 });
      continue;
    }
    if (onCard && r.kind === 'expense') {
      onCard.spending += r.cents;
      addTo(onCard.categories, categoryName(r.categoryId), r.cents);
    }
  }

  const reviews: CardReview[] = cards.map((c) => {
    const w = work.get(c.id)!;
    const fee = Math.max(0, w.fee);
    const { product, guessed } = cardProductFor({ name: c.name, institutionName: c.institutionName, cardProduct: c.cardProduct ?? null }, fee, products);
    const catalog = product ? catalogFor(product, guessed, rowsByCard.get(c.id)!, fee, categoryName, window, (key) => perkChoice(c.id, key)) : null;
    const value = catalog ? catalogValue(catalog) : w.benefits;
    return {
      accountId: c.id,
      name: c.name,
      institutionName: c.institutionName,
      feeCents: fee,
      lastFeeDate: fee > 0 ? w.lastFee : null,
      benefitsCents: w.benefits,
      benefitTypes: sortDown([...w.types.values()].filter((t) => t.cents !== 0)),
      credits: sortDown([...w.credits.values()].filter((t) => t.cents !== 0)),
      netCents: value - fee,
      coveredPercent: fee > 0 ? Math.round((value * 100) / fee) : null,
      verdict: verdictOf(fee, value),
      spendingCents: w.spending,
      spendingCategories: sortDown([...w.categories.values()].filter((t) => t.cents > 0)),
      valueCents: value,
      catalog,
    };
  });
  // Cards with a fee first (the ones worth a look), then by how much came back.
  reviews.sort((a, b) => Number(b.feeCents > 0) - Number(a.feeCents > 0) || b.feeCents - a.feeCents || b.valueCents - a.valueCents);

  // Totals cover only the cards that charged a fee: a no-fee card's cash back doesn't pay for another card's fee.
  const withFee = reviews.filter((c) => c.feeCents > 0);
  const feeCents = withFee.reduce((s, c) => s + c.feeCents, 0);
  const benefitsCents = withFee.reduce((s, c) => s + c.valueCents, 0);
  return { from: window.from, to: window.to, cards: reviews, elsewhereCents: elsewhere, totals: { feeCents, benefitsCents, netCents: benefitsCents - feeCents } };
}

/** Rewards are cashed in as these card-benefit categories; for a known card they're counted as earned instead. */
const REDEEMED = new Set(['Points redemption', 'Cash back']);

/** Everything a known card counted for: benefits, other credits and rewards. */
export const catalogValue = (c: CardCatalog) => c.benefits.reduce((s, b) => s + b.valueCents, 0) + c.otherCreditsCents + c.rewards.cents;

/**
 * Tracks a known card's benefits in its rows: statement credits by their description (capped at what
 * the benefit offers), anniversary points once a fee posted, perks the household says it uses, and
 * rewards earned on spending at the card's rates.
 */
export function catalogFor(
  product: CardProduct,
  guessed: boolean,
  rows: ReportTxn[],
  feeCents: number,
  categoryName: (id: number | null) => string,
  window: { from: string; to: string },
  using: (benefitKey: string) => boolean | null,
): CardCatalog {
  const text = (r: ReportTxn) => `${r.merchant} ${r.description}`;
  const fees = new Set(rows.filter((r) => isAnnualFee(text(r))));
  const benefits = product.benefits.filter((b) => !b.until || b.until >= window.from);
  // Money back to the card (income, or a refund filed as spending), each matched to at most one benefit.
  const matched = new Map<string, number>();
  const lastDate = new Map<string, string>();
  const matchedRows = new Set<ReportTxn>();
  for (const r of rows) {
    if (fees.has(r)) continue;
    const back = r.kind === 'income' ? r.cents : -r.cents;
    // Points cashed in ("POINTS REDEMPTION TRAVEL CREDIT") are rewards, not one of the card's credits.
    if (back <= 0 || REDEEMED.has(categoryName(r.categoryId))) continue;
    const benefit = benefits.find((b) => b.match?.test(text(r)));
    if (!benefit) continue;
    matched.set(benefit.key, (matched.get(benefit.key) ?? 0) + back);
    if (r.date > (lastDate.get(benefit.key) ?? '')) lastDate.set(benefit.key, r.date);
    matchedRows.add(r);
  }

  // Rewards on spending: the first matching rule's rate, the base rate past a rule's yearly cap.
  const spend = rows.filter((r) => r.kind === 'expense' && !fees.has(r) && !matchedRows.has(r));
  const lines = new Map<string, RewardLine>();
  const ruleSpend = new Map<string, number>();
  const base = `Everything else`;
  for (const r of spend) {
    const category = categoryName(r.categoryId);
    const rule = product.earn.find((e) => (e.text && e.text.test(text(r))) || (e.categories && e.categories.includes(category)));
    const add = (label: string, rate: number, cents: number) => {
      if (cents === 0) return;
      const line = lines.get(label) ?? { label, rate, spendCents: 0, points: 0 };
      line.spendCents += cents;
      lines.set(label, line);
    };
    if (!rule) {
      add(base, product.baseRate, r.cents);
      continue;
    }
    // Past a rule's yearly spending cap, the rest of a charge earns the base rate.
    const sofar = ruleSpend.get(rule.label) ?? 0;
    const room = rule.capSpendCents ? Math.max(0, rule.capSpendCents - sofar) : Infinity;
    const atRate = r.cents > 0 ? Math.min(r.cents, room) : r.cents;
    ruleSpend.set(rule.label, sofar + atRate);
    add(rule.label, rule.rate, atRate);
    add(base, product.baseRate, r.cents - atRate);
  }
  for (const line of lines.values()) line.points = Math.max(0, Math.round((line.spendCents * line.rate) / 100));
  const rewardLines = [...lines.values()].filter((l) => l.spendCents > 0).sort((a, b) => b.points - a.points);
  const points = rewardLines.reduce((s, l) => s + l.points, 0);

  // Monthly credits used at checkout: the months with a matching charge on the card.
  const months = lastTwelveMonths(window.to);
  const usedMonths = new Map<string, Set<string>>();
  const lastUse = new Map<string, string>();
  for (const b of benefits) {
    if (!b.monthlyUse) continue;
    const set = new Set<string>();
    for (const r of spend) {
      if (r.cents <= 0 || r.date < window.from || r.date > window.to || !b.monthlyUse.test(text(r))) continue;
      set.add(r.date.slice(0, 7));
      if (r.date > (lastUse.get(b.key) ?? '')) lastUse.set(b.key, r.date);
    }
    // A statement credit for it counts that month too.
    for (const r of rows) if (matchedRows.has(r) && b.match?.test(text(r))) set.add(r.date.slice(0, 7));
    usedMonths.set(b.key, set);
  }

  // The largest Southwest charge, for a 10% flight discount code.
  const biggestFlight = Math.max(0, ...spend.filter((r) => /southwest/i.test(text(r))).map((r) => r.cents));

  const lineFor = (b: Benefit): BenefitLine => {
    const choice = b.toggle ? using(b.key) : null;
    const found = matched.get(b.key) ?? 0;
    const face = b.key === 'flight_discount' ? Math.round(biggestFlight / 10) : b.yearlyCents;
    let status: BenefitStatus = 'unused';
    let value = 0;
    const monthly = usedMonths.get(b.key);
    if (monthly) {
      const count = months.filter((m) => monthly.has(m)).length;
      value = Math.min(Math.round((b.yearlyCents * count) / 12), b.capCents ?? b.yearlyCents);
      status = count === 0 ? 'unused' : count >= months.length ? 'used' : 'partly';
    } else if (b.anniversaryPoints) {
      if (feeCents > 0) {
        status = 'expected';
        value = Math.round(b.anniversaryPoints * product.pointCents);
      }
    } else if (found > 0) {
      value = Math.min(found, b.capCents ?? b.yearlyCents);
      status = value >= Math.min(b.yearlyCents, b.capCents ?? b.yearlyCents) ? 'used' : 'partly';
    } else if (choice === true) {
      status = 'using';
      value = face;
    } else if (choice === false) status = 'off';
    return {
      key: b.key,
      name: b.name,
      status,
      valueCents: value,
      faceCents: b.anniversaryPoints ? Math.round(b.anniversaryPoints * product.pointCents) : face,
      matchedCents: found,
      toggle: Boolean(b.toggle),
      using: choice,
      resets: b.resets,
      how: b.how,
      until: b.until ?? null,
      period: b.period ?? null,
      activate: Boolean(b.activate),
      lastMatchedDate: lastDate.get(b.key) ?? lastUse.get(b.key) ?? null,
      months: monthly ? months.map((month) => ({ month, used: monthly.has(month) })) : null,
    };
  };
  const benefitLines = benefits.map(lineFor);

  let otherCredits = 0;
  let redeemed = 0;
  for (const r of rows) {
    if (r.kind !== 'income' || r.area !== 'card_benefit' || matchedRows.has(r) || fees.has(r)) continue;
    if (REDEEMED.has(categoryName(r.categoryId))) redeemed += r.cents;
    else otherCredits += r.cents;
  }

  return {
    key: product.key,
    name: product.name,
    guessed,
    checkedOn: product.checkedOn,
    sources: product.sources,
    pointsLabel: product.pointsLabel,
    pointCents: product.pointCents,
    issuer: product.issuer,
    annualFeeCents: product.annualFeeCents,
    changes: product.changes ?? [],
    benefits: benefitLines,
    alsoIncluded: product.alsoIncluded,
    rewards: { points, cents: Math.round(points * product.pointCents), lines: rewardLines },
    otherCreditsCents: otherCredits,
    redeemedCents: redeemed,
    leftCents: benefitLines.reduce((s, b) => s + Math.max(0, b.faceCents - b.valueCents), 0),
  };
}

export const STATUS_TEXT: Record<BenefitStatus, string> = {
  used: 'used',
  partly: 'partly used',
  using: 'household says they use it',
  expected: 'posts automatically each anniversary',
  unused: 'not used (no credit or matching charge found)',
  off: 'household says they don’t use it',
};

/** A card worth showing: it charged a fee, paid a benefit, or was used. */
export const cardHasActivity = (c: CardReview) => c.feeCents > 0 || c.benefitsCents !== 0 || c.spendingCents !== 0;

const CREDIT_LINES = 10;
const CATEGORY_LINES = 6;

/**
 * The text sent to Gemini (or copied into any AI app): each card's name, fee, benefits by type and
 * credit, and what was bought on it, in whole dollars. No account numbers, dates, notes or names of
 * people. Null when no card has any activity.
 */
export function buildCardPrompt(review: CardsReview): string | null {
  const cards = review.cards.filter(cardHasActivity);
  if (cards.length === 0) return null;
  const $ = (cents: number) => `$${dollars(cents).toLocaleString('en-US')}`;
  const lines: string[] = [
    'You are helping a US household decide whether their credit cards are worth their annual fees.',
    'Below is the last 12 months for each card: the annual fee charged, the benefits that came back as',
    'statement credits, points redemptions, cash back or bonuses, and what was bought on the card.',
    'Points still sitting unredeemed in the card account are not counted.',
    '',
  ];
  for (const c of cards) {
    lines.push(`## ${c.name}${c.institutionName ? ` (${c.institutionName})` : ''}`);
    lines.push(`Annual fee charged: ${c.feeCents > 0 ? $(c.feeCents) : 'none seen'}`);
    lines.push(`Benefits received: ${$(c.benefitsCents)}${c.feeCents > 0 ? ` (${c.coveredPercent}% of the fee)` : ''}`);
    for (const t of c.benefitTypes) lines.push(`- ${t.name}: ${$(t.cents)}`);
    if (c.credits.length > 0) {
      lines.push('Credits by description:');
      for (const l of c.credits.slice(0, CREDIT_LINES)) lines.push(`- ${l.name}: ${l.count}×, ${$(l.cents)} total`);
    }
    if (c.catalog) {
      const k = c.catalog;
      lines.push(`Card product (${k.guessed ? 'guessed by Tally' : 'chosen by the household'}): ${k.name}`);
      lines.push(`Value counted: ${$(c.valueCents)}${c.feeCents > 0 ? ` (${c.coveredPercent}% of the fee)` : ''}. Its listed benefits, as tracked:`);
      for (const b of k.benefits) {
        const monthsText = b.months ? ` (used in ${b.months.filter((m) => m.used).length} of the last 12 months)` : '';
        lines.push(`- ${b.name}: ${STATUS_TEXT[b.status]}${monthsText}, ${$(b.valueCents)} counted of ${$(b.faceCents)} a year`);
      }
      lines.push(`- Rewards earned on spending (estimate): ${k.rewards.points.toLocaleString('en-US')} ${k.pointsLabel}, about ${$(k.rewards.cents)}`);
      if (k.otherCreditsCents > 0) lines.push(`- Other credits: ${$(k.otherCreditsCents)}`);
    }
    lines.push(`Spending on the card: ${$(c.spendingCents)}`);
    for (const s of c.spendingCategories.slice(0, CATEGORY_LINES)) lines.push(`- ${s.name}: ${$(s.cents)}`);
    lines.push('');
  }
  if (review.elsewhereCents > 0) lines.push(`Card benefits paid into other accounts (not tied to one card): ${$(review.elsewhereCents)}`, '');
  lines.push(
    'For each card with an annual fee:',
    '1. Say plainly whether the fee was covered by the benefits actually used, and by how much.',
    '2. List the benefits that look unused or only partly used (from the tracked list, or from what you know of the card when it has no list), with their yearly value and how to use each one.',
    '3. Give 2–4 concrete steps to get more value (which credits to use, which spending to move onto which card).',
    '4. Say whether to keep it, downgrade to a no-fee version, or cancel, and why.',
    'Then one short paragraph on the whole set of cards: which card to use for which spending category.',
    'Be concise. Use a heading per card and short bullet points. Say when you are unsure which exact card version it is.',
  );
  return lines.join('\n');
}
