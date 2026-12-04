/**
 * What each card offers (bug #34): yearly credits, perks and points, how each shows up in the bank's
 * transactions, and how the card earns rewards. Card fees vs. benefits uses it to show which benefits
 * were used, which were left on the table, and what the card was really worth next to its fee.
 *
 * Checked against the issuers' own pages and 2026 reviews on 2026-12-04. Issuers change these often:
 * update `checkedOn` with any edit, and keep values in cents per year.
 */

export type Benefit = {
  key: string;
  name: string;
  /** Face value per year, in cents (a once-every-4-years credit counts a quarter of it). */
  yearlyCents: number;
  /** Most that matching transactions can count in 12 months (defaults to `yearlyCents`). */
  capCents?: number;
  /** A statement credit's description, matched against money coming back to the card. */
  match?: RegExp;
  /** Points or miles deposited each card anniversary (counted once a yearly fee has posted). */
  anniversaryPoints?: number;
  /**
   * A monthly credit used at checkout instead of coming back as a statement credit (DoorDash promos):
   * charges on the card that this matches. Each calendar month with one counts that month's share of
   * `yearlyCents` (a twelfth), so the benefit is tracked month by month from the card's activity.
   */
  monthlyUse?: RegExp;
  /** A perk that leaves no transaction (or may not): the person marks whether they use it. */
  toggle?: boolean;
  /** How it resets, in a few words. */
  resets: string;
  /** How to use it. */
  how: string;
  /** Last day it's offered, when the issuer set one. */
  until?: string;
  /**
   * When an unused statement credit is lost, for the "use it before it resets" warning: each card
   * anniversary, Jan 1, or Jan 1 and Jul 1. Left out for perks that reset monthly or never.
   */
  period?: 'anniversary' | 'calendar' | 'half';
  /** Has to be turned on with the bank (or the partner) before it pays out. */
  activate?: boolean;
};

/** A change the issuer announced, for the "coming change" warning. */
export type CardChange = {
  /** Stays the same for one change, so it's announced once. */
  key: string;
  /** The day it takes effect. */
  on: string;
  what: string;
  /** What to do about it before then. */
  watchOut: string;
};

/** Points per dollar for spending that matches: by Tally category name, or by the transaction's text. */
export type EarnRule = { label: string; rate: number; categories?: string[]; text?: RegExp; capSpendCents?: number };

export type CardProduct = {
  key: string;
  name: string;
  issuer: string;
  annualFeeCents: number;
  /** Finds the card by its name in the bank (or nickname). */
  nameMatch: RegExp;
  /** The bank Plaid reports, to guess the card from its fee when the bank names it only "CREDIT CARD". */
  institution: RegExp;
  /** What one point or mile is worth, in cents (tenths allowed). */
  pointCents: number;
  pointsLabel: string;
  earn: EarnRule[];
  baseRate: number;
  benefits: Benefit[];
  /** Real protections and status with no yearly dollar value. */
  alsoIncluded: string[];
  sources: string[];
  checkedOn: string;
  /** Changes the issuer has announced and that haven't happened yet. */
  changes?: CardChange[];
};

const GLOBAL_ENTRY: Benefit = {
  key: 'global_entry',
  name: 'Global Entry / TSA PreCheck credit',
  yearlyCents: 3_000,
  capCents: 12_000,
  match: /global entry|tsa ?pre|precheck|nexus/i,
  toggle: true,
  resets: 'Up to $120 once every 4 years',
  how: 'Pay the Global Entry ($120) or TSA PreCheck fee with this card; it comes back as a statement credit. Mark it as used if you got it in the last 4 years.',
};

const LOUNGES = (name: string, how: string): Benefit => ({
  key: 'lounges',
  name,
  // Priority Pass's own price for an unlimited membership; counted only when you use the lounges.
  yearlyCents: 46_900,
  toggle: true,
  resets: 'Membership while you hold the card',
  activate: true,
  how,
});

/**
 * The cards Tally ships with. Each Tally keeps its own copy in the database once a card is edited,
 * looked up or re-checked (`card_products`, src/server/card-products.ts), and that copy wins.
 */
export const CARD_PRODUCTS: CardProduct[] = [
  {
    key: 'venture_x',
    name: 'Capital One Venture X',
    issuer: 'Capital One',
    annualFeeCents: 39_500,
    nameMatch: /venture\s*x/i,
    institution: /capital one/i,
    pointCents: 1,
    pointsLabel: 'miles',
    earn: [
      { label: 'Hotels and rental cars through Capital One Travel', rate: 10, text: /COT\*(HTL|CAR)|capital one travel.*(hotel|car)/i },
      { label: 'Flights and other Capital One Travel bookings', rate: 5, text: /COT\*|capital one travel/i },
    ],
    baseRate: 2,
    benefits: [
      {
        key: 'travel_credit',
        name: '$300 Capital One Travel credit',
        yearlyCents: 30_000,
        match: /travel credit|capital one travel credit|cap one travel/i,
        resets: 'Each card anniversary; unused credit expires',
        period: 'anniversary',
        how: 'Book a flight, hotel or rental car through Capital One Travel with this card; the credit posts as a statement credit. Bookings made directly with the airline or hotel don’t count.',
      },
      {
        key: 'anniversary_miles',
        name: '10,000 anniversary miles',
        yearlyCents: 10_000,
        anniversaryPoints: 10_000,
        resets: 'Each card anniversary',
        how: 'Posted automatically each anniversary. Worth $100 toward travel (Purchase Eraser) or more when moved to an airline partner.',
      },
      GLOBAL_ENTRY,
      LOUNGES('Capital One Lounges and Priority Pass', 'Enroll in Priority Pass from the card’s Benefits tab, then show the card or the digital pass at the lounge.'),
      {
        key: 'hotel_experience',
        name: 'Premier / Lifestyle Collection hotel credit',
        yearlyCents: 10_000,
        match: /premier collection|lifestyle collection|experience credit/i,
        toggle: true,
        resets: 'Up to $100 per stay',
        how: 'Book a Premier Collection hotel (or Lifestyle Collection, $50) through Capital One Travel; the hotel applies the credit at checkout. Counted once a year here.',
      },
    ],
    alsoIncluded: ['Hertz status upgrade (enroll on the Benefits tab)', 'Cell phone protection up to $800 when you pay the phone bill with this card', 'Primary rental car coverage', 'No foreign transaction fees'],
    sources: ['https://www.capitalone.com/credit-cards/venture-x/'],
    checkedOn: '2026-12-04',
  },
  {
    key: 'sapphire_reserve',
    name: 'Chase Sapphire Reserve',
    issuer: 'Chase',
    annualFeeCents: 79_500,
    nameMatch: /sapphire\s*reserve/i,
    institution: /chase/i,
    pointCents: 1,
    pointsLabel: 'points',
    earn: [
      { label: 'Chase Travel (including The Edit)', rate: 8, text: /chase travel|CL \*chase/i },
      { label: 'Lyft', rate: 5, text: /lyft/i },
      { label: 'Dining, coffee and delivery', rate: 3, categories: ['Restaurants', 'Coffee', 'Business meals'] },
      { label: 'Flights and hotels booked direct', rate: 4, categories: ['Travel', 'Business travel'] },
    ],
    baseRate: 1,
    benefits: [
      {
        key: 'travel_credit',
        name: '$300 travel credit',
        yearlyCents: 30_000,
        match: /travel credit/i,
        resets: 'Each card anniversary',
        period: 'anniversary',
        how: 'Automatic: the first $300 of travel each card year (flights, hotels, parking, rideshare, transit) comes back as a statement credit.',
      },
      {
        key: 'the_edit',
        name: '$500 The Edit hotel credit',
        yearlyCents: 50_000,
        match: /the edit/i,
        resets: 'Each year, as two $250 credits',
        period: 'half',
        how: 'Prepay a stay of 2+ nights at a hotel in The Edit on Chase Travel; up to $250 back per booking.',
      },
      {
        key: 'select_hotels',
        name: '$250 select hotels credit (2026 only)',
        yearlyCents: 25_000,
        match: /select hotels? credit/i,
        resets: 'One time, through Dec 31, 2026',
        how: 'Prepay a stay at a select hotel brand on Chase Travel before the end of 2026.',
        until: '2026-12-31',
      },
      {
        key: 'dining',
        name: '$300 Exclusive Tables dining credit',
        yearlyCents: 30_000,
        match: /dining credit|exclusive tables|sapphire.*dining/i,
        resets: '$150 Jan–Jun and $150 Jul–Dec',
        period: 'half',
        how: 'Eat at a Sapphire Reserve Exclusive Tables restaurant booked on OpenTable and pay with this card.',
      },
      {
        key: 'stubhub',
        name: '$300 StubHub / viagogo credit',
        yearlyCents: 30_000,
        match: /stubhub|viagogo/i,
        resets: '$150 Jan–Jun and $150 Jul–Dec',
        period: 'half',
        how: 'Activate it in your Chase account first, then buy tickets on StubHub or viagogo with this card.',
        until: '2027-12-31',
      },
      {
        key: 'apple',
        name: 'Apple TV+ and Apple Music',
        yearlyCents: 32_400,
        toggle: true,
        activate: true,
        resets: 'Complimentary subscription',
        how: 'Activate from the Chase benefits page by Jun 22, 2027, then cancel any Apple TV+ or Apple Music you pay for separately.',
        until: '2027-06-22',
      },
      {
        key: 'dashpass',
        name: 'DashPass membership',
        yearlyCents: 12_000,
        toggle: true,
        activate: true,
        resets: 'Membership while you hold the card',
        how: 'Activate DashPass with this card from the Chase benefits page ($120/year value: $0 delivery fees on eligible orders).',
        until: '2029-12-31',
      },
      {
        key: 'doordash',
        name: 'Up to $35/month DoorDash promos',
        yearlyCents: 42_000,
        monthlyUse: /doordash|\bdd \*/i,
        resets: 'Monthly; promos don’t roll over',
        how: 'Pay for DoorDash with this card each month: a $15 restaurant promo and two $10 grocery/retail promos apply at checkout (DashPass must be active). Each month with a DoorDash charge on the card counts as used.',
        until: '2029-12-31',
      },
      {
        key: 'lyft',
        name: '$10/month Lyft credit',
        yearlyCents: 12_000,
        monthlyUse: /\blyft\b/i,
        activate: true,
        resets: 'Monthly, in the Lyft app',
        how: 'Add this card in the Lyft app and pay for a ride with it each month; the $10 comes off in the app and doesn’t carry over. Each month with a Lyft charge on the card counts as used.',
        until: '2027-09-30',
      },
      {
        key: 'peloton',
        name: '$10/month Peloton credit',
        yearlyCents: 12_000,
        match: /peloton/i,
        resets: 'Monthly',
        how: 'Activate it, then pay an eligible Peloton membership with this card.',
        until: '2027-12-31',
      },
      GLOBAL_ENTRY,
      LOUNGES('Priority Pass and Sapphire Lounges', 'Activate Priority Pass Select from the Chase benefits page; up to two guests free.'),
    ],
    alsoIncluded: ['IHG One Rewards Platinum Elite status (through 2027)', 'Primary rental car coverage', 'Trip delay, cancellation and lost luggage insurance', 'Purchase protection and extended warranty', 'No foreign transaction fees'],
    sources: ['https://creditcards.chase.com/rewards-credit-cards/sapphire/reserve'],
    checkedOn: '2026-12-04',
  },
  {
    key: 'southwest_plus',
    name: 'Southwest Rapid Rewards Plus',
    issuer: 'Chase',
    annualFeeCents: 9_900,
    nameMatch: /southwest|rapid rewards/i,
    institution: /chase/i,
    // Southwest points are usually worth about 1.3¢ toward fares.
    pointCents: 1.3,
    pointsLabel: 'points',
    earn: [
      { label: 'Southwest purchases', rate: 2, text: /southwest/i },
      { label: 'Lyft', rate: 2, text: /lyft/i },
      { label: 'Gas and groceries (first $5,000 a year)', rate: 2, categories: ['Gas & car', 'Groceries'], capSpendCents: 500_000 },
    ],
    baseRate: 1,
    benefits: [
      {
        key: 'anniversary_points',
        name: '3,000 anniversary points',
        yearlyCents: 3_900,
        anniversaryPoints: 3_000,
        resets: 'Each card anniversary',
        how: 'Posted automatically to your Rapid Rewards account each anniversary.',
      },
      {
        key: 'checked_bag',
        name: 'First checked bag free',
        yearlyCents: 9_000,
        toggle: true,
        resets: 'Every Southwest flight',
        how: 'Put your Rapid Rewards number on the booking; the first bag is free for you and up to 8 people on it ($45 a bag each way; counted here as one round trip).',
      },
      {
        key: 'flight_discount',
        name: '10% flight discount code',
        yearlyCents: 0,
        toggle: true,
        resets: 'One code each card anniversary',
        how: 'The code appears in your Rapid Rewards account within 15 days of the anniversary; it takes 10% off one booking’s base fare (not Basic fares). Its value here is 10% of your largest Southwest charge.',
      },
      {
        key: 'inflight',
        name: '25% back on inflight purchases',
        yearlyCents: 0,
        match: /inflight|in-flight/i,
        resets: 'Every flight',
        how: 'Pay for drinks and Wi-Fi on Southwest flights with this card.',
      },
      {
        key: 'dashpass',
        name: 'DashPass membership',
        yearlyCents: 12_000,
        toggle: true,
        activate: true,
        resets: 'Membership while you hold the card',
        how: 'Activate DashPass with this card ($120/year value: $0 delivery fees on eligible orders).',
        until: '2027-12-31',
      },
      {
        key: 'doordash',
        name: '$10/month DoorDash credit',
        yearlyCents: 12_000,
        monthlyUse: /doordash|\bdd \*/i,
        resets: 'Monthly; doesn’t roll over',
        how: 'Pay for a non-restaurant DoorDash order (grocery, convenience, retail) with this card each month; $10 comes off at checkout. Each month with a DoorDash charge on the card counts as used.',
        until: '2027-12-31',
      },
      {
        key: 'instacart',
        name: '$10/month Instacart credit',
        yearlyCents: 12_000,
        // An Instacart order, not the Instacart+ membership fee itself.
        monthlyUse: /^(?!.*(membership|instacart\+)).*(instacart|\bic\*)/i,
        activate: true,
        resets: 'Monthly, while Instacart+ is active',
        how: 'Activate the free 3 months of Instacart+ with this card, then pay for an Instacart order with it each month; the $10 applies while Instacart+ stays on (it costs $99/year after the free months). Each month with an Instacart order on the card counts as used.',
        until: '2027-12-31',
      },
    ],
    alsoIncluded: ['Group 5 boarding and a Standard seat 48 hours before departure', 'Points count toward Companion Pass and A-List', 'No foreign transaction fees'],
    sources: ['https://creditcards.chase.com/southwest/plus-credit-card'],
    checkedOn: '2026-12-04',
  },
];

/** Stored when the person says their card isn't one of the listed ones. */
export const OTHER_CARD = 'other';

export const productByKey = (key: string | null | undefined, products: CardProduct[] = CARD_PRODUCTS) => products.find((p) => p.key === key) ?? null;

/**
 * The card's product: the person's choice, else a guess from its name, else from its bank and the
 * annual fee it charged. `guessed` says it wasn't chosen.
 */
export function cardProductFor(
  card: { name: string; institutionName: string | null; cardProduct: string | null },
  feeCents: number,
  products: CardProduct[] = CARD_PRODUCTS,
): { product: CardProduct | null; guessed: boolean } {
  if (card.cardProduct) return { product: productByKey(card.cardProduct, products), guessed: false };
  const byName = products.find((p) => p.nameMatch.test(card.name));
  if (byName) return { product: byName, guessed: true };
  const byFee = feeCents > 0 ? products.filter((p) => p.annualFeeCents === feeCents && p.institution.test(card.institutionName ?? '')) : [];
  return { product: byFee.length === 1 ? byFee[0]! : null, guessed: true };
}
