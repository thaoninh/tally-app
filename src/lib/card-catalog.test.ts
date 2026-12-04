import { describe, expect, it } from 'vitest';
import { CARD_PRODUCTS, cardProductFor } from './card-catalog';
import { lastTwelveMonths, reviewCards } from './card-review';
import { toData } from './card-product-data';
import type { ReportTxn } from './report';
import { readSharedFile, writeSharedFile } from './shared-cards';

const window = { from: '2025-12-05', to: '2026-12-04' };
let nextId = 1;
const row = (fields: Partial<ReportTxn> & Pick<ReportTxn, 'accountId' | 'kind' | 'cents'>): ReportTxn => ({
  id: nextId++,
  date: '2026-06-01',
  area: 'personal',
  categoryId: null,
  merchant: '',
  description: '',
  recurring: false,
  fixedCost: false,
  source: 'plaid',
  ...fields,
});
const names: Record<number, string> = { 1: 'Statement credit', 2: 'Points redemption', 3: 'Restaurants', 4: 'Travel', 5: 'Groceries', 6: 'Gas & car', 7: 'Shopping' };
const nameOf = (id: number | null) => (id === null ? 'No category' : names[id]!);
const benefit = (id: number, cents: number, description: string) => row({ accountId: id, kind: 'income', area: 'card_benefit', categoryId: 1, cents, description });

describe('card catalog', () => {
  it('has unique keys and sane values', () => {
    expect(new Set(CARD_PRODUCTS.map((p) => p.key)).size).toBe(CARD_PRODUCTS.length);
    for (const p of CARD_PRODUCTS) {
      expect(new Set(p.benefits.map((b) => b.key)).size).toBe(p.benefits.length);
      expect(p.annualFeeCents).toBeGreaterThan(0);
      for (const b of p.benefits) expect(Number.isInteger(b.yearlyCents)).toBe(true);
    }
  });

  it('guesses the card from its name, or its bank and fee, and a choice wins', () => {
    expect(cardProductFor({ name: 'Venture X', institutionName: 'Capital One', cardProduct: null }, 0)).toMatchObject({ product: { key: 'venture_x' }, guessed: true });
    expect(cardProductFor({ name: 'CREDIT CARD', institutionName: 'Chase', cardProduct: null }, 79_500).product?.key).toBe('sapphire_reserve');
    expect(cardProductFor({ name: 'CREDIT CARD', institutionName: 'Chase', cardProduct: null }, 9_900).product?.key).toBe('southwest_plus');
    expect(cardProductFor({ name: 'CREDIT CARD', institutionName: 'Chase', cardProduct: null }, 0).product).toBeNull();
    expect(cardProductFor({ name: 'CREDIT CARD', institutionName: 'Chase', cardProduct: 'other' }, 79_500)).toEqual({ product: null, guessed: false });
    expect(cardProductFor({ name: 'CREDIT CARD', institutionName: 'Chase', cardProduct: 'southwest_plus' }, 79_500)).toMatchObject({ product: { key: 'southwest_plus' }, guessed: false });
  });
});

describe('tracking a known card’s benefits', () => {
  const reserve = { id: 3, name: 'CREDIT CARD', institutionName: 'Chase' };
  const venture = { id: 10, name: 'Venture X', institutionName: 'Capital One' };
  const rows = [
    row({ accountId: 3, kind: 'expense', cents: 79_500, description: 'ANNUAL MEMBERSHIP FEE' }),
    benefit(3, 5_023, 'TRAVEL CREDIT $300/YEAR'),
    benefit(3, 12_376, 'TRAVEL CREDIT $300/YEAR'),
    benefit(3, 12_601, 'TRAVEL CREDIT $300/YEAR'),
    benefit(3, 25_000, 'THE EDIT $500/YEAR CREDIT'),
    benefit(3, 25_000, 'SELECT HOTELS CREDIT $250'),
    // A Global Entry credit filed under Travel (a refund on the card) still counts.
    row({ accountId: 3, kind: 'expense', cents: -12_000, categoryId: 4, description: 'GLOBAL ENTRY CREDIT' }),
    row({ accountId: 3, kind: 'expense', cents: 100_000, categoryId: 3, merchant: 'Pho' }),
    row({ accountId: 3, kind: 'expense', cents: 156_718, categoryId: 4, merchant: 'CL *Chase Travel' }),
    row({ accountId: 3, kind: 'expense', cents: 50_000, categoryId: 7, merchant: 'Costco' }),
    // Points cashed in: already counted as rewards earned.
    row({ accountId: 3, kind: 'income', area: 'card_benefit', categoryId: 2, cents: 7_000, description: 'POINTS REDEMPTION' }),
    row({ accountId: 10, kind: 'expense', cents: 39_500, description: 'CAPITAL ONE MEMBER FEE' }),
    row({ accountId: 10, kind: 'expense', cents: 78_097, categoryId: 4, merchant: 'COT*HTL' }),
    row({ accountId: 10, kind: 'expense', cents: 10_000, categoryId: 3, merchant: 'Popeyes' }),
    // Miles cashed in against travel read like a credit, but they're rewards, not the $300 travel credit.
    row({ accountId: 10, kind: 'income', area: 'card_benefit', categoryId: 2, cents: 5_000, description: 'POINTS REDEMPTION TRAVEL CREDIT' }),
  ];
  const perks = (accountId: number, key: string) => (accountId === 3 && key === 'apple' ? true : accountId === 3 && key === 'lyft' ? false : null);

  it('counts each credit once, capped, with perks you use, anniversary points and rewards', () => {
    const review = reviewCards([reserve, venture], rows, nameOf, window, perks);
    const csr = review.cards.find((c) => c.accountId === 3)!;
    const k = csr.catalog!;
    expect(k).toMatchObject({ key: 'sapphire_reserve', guessed: true, redeemedCents: 7_000, otherCreditsCents: 0 });
    const by = Object.fromEntries(k.benefits.map((b) => [b.key, b]));
    expect(by.travel_credit).toMatchObject({ status: 'used', valueCents: 30_000, matchedCents: 30_000 });
    expect(by.the_edit).toMatchObject({ status: 'partly', valueCents: 25_000, faceCents: 50_000 });
    expect(by.select_hotels).toMatchObject({ status: 'used', valueCents: 25_000 });
    expect(by.global_entry).toMatchObject({ status: 'used', valueCents: 12_000 });
    expect(by.apple).toMatchObject({ status: 'using', valueCents: 32_400 });
    // Tracked from Lyft charges now, so an old "Not using" mark doesn't apply.
    expect(by.lyft).toMatchObject({ status: 'unused', valueCents: 0, toggle: false });
    expect(by.dining).toMatchObject({ status: 'unused', valueCents: 0 });
    // 8× Chase Travel, 3× dining, 1× the rest.
    expect(k.rewards.points).toBe(Math.round(156_718 * 8 / 100) + 3_000 + 500);
    expect(k.rewards.cents).toBe(k.rewards.points);
    const benefitsCounted = 30_000 + 25_000 + 25_000 + 12_000 + 32_400;
    expect(csr.valueCents).toBe(benefitsCounted + k.rewards.cents);
    expect(csr.netCents).toBe(csr.valueCents - 79_500);
    expect(csr.verdict).toBe('covered');
    // What was left: half of The Edit, all of dining, StubHub, DashPass, DoorDash promos, Lyft, Peloton, lounges.
    expect(k.leftCents).toBe(25_000 + 30_000 + 30_000 + 12_000 + 42_000 + 12_000 + 12_000 + 46_900);
  });

  it('shows Venture X’s unused travel credit next to the hotel booked through Capital One Travel', () => {
    const vx = reviewCards([reserve, venture], rows, nameOf, window, perks).cards.find((c) => c.accountId === 10)!;
    const by = Object.fromEntries(vx.catalog!.benefits.map((b) => [b.key, b]));
    expect(by.travel_credit).toMatchObject({ status: 'unused', valueCents: 0 });
    expect(vx.catalog!.redeemedCents).toBe(5_000);
    expect(by.anniversary_miles).toMatchObject({ status: 'expected', valueCents: 10_000 });
    expect(vx.catalog!.rewards.points).toBe(Math.round(78_097 * 10 / 100) + 200);
    expect(vx.valueCents).toBe(10_000 + vx.catalog!.rewards.cents);
  });

  it('caps Southwest’s 2× gas and groceries at $5,000 a year and values the 10% code from the largest fare', () => {
    const sw = { id: 1, name: 'CREDIT CARD', institutionName: 'Chase' };
    const review = reviewCards(
      [sw],
      [
        row({ accountId: 1, kind: 'expense', cents: 9_900, description: 'ANNUAL MEMBERSHIP FEE' }),
        row({ accountId: 1, kind: 'expense', cents: 450_000, categoryId: 5, merchant: 'H-E-B' }),
        row({ accountId: 1, kind: 'expense', cents: 100_000, categoryId: 6, merchant: 'Shell' }),
        row({ accountId: 1, kind: 'expense', cents: 141_540, categoryId: 4, merchant: 'Southwest' }),
      ],
      nameOf,
      window,
      (_, key) => key === 'flight_discount',
    );
    const k = review.cards[0]!.catalog!;
    expect(k.key).toBe('southwest_plus');
    // $4,500 + $1,000 of gas/groceries: the first $5,000 at 2×, the last $500 at 1×.
    const lines = Object.fromEntries(k.rewards.lines.map((l) => [l.label, l.points]));
    expect(lines['Gas and groceries (first $5,000 a year)']).toBe(10_000);
    expect(lines['Everything else']).toBe(500);
    expect(lines['Southwest purchases']).toBe(2_831);
    expect(k.rewards.cents).toBe(Math.round(13_331 * 1.3));
    const by = Object.fromEntries(k.benefits.map((b) => [b.key, b]));
    expect(by.anniversary_points).toMatchObject({ status: 'expected', valueCents: 3_900 });
    expect(by.flight_discount).toMatchObject({ status: 'using', valueCents: 14_154 });
  });

  it('tracks DoorDash month by month from DoorDash charges on the card (bug #31)', () => {
    const doordash = (accountId: number, date: string, cents: number, merchant = 'DoorDash') => row({ accountId, kind: 'expense', cents, categoryId: 3, merchant, date });
    const sw = { id: 1, name: 'CREDIT CARD', institutionName: 'Chase' };
    const review = reviewCards(
      [reserve, sw],
      [
        row({ accountId: 3, kind: 'expense', cents: 79_500, description: 'ANNUAL MEMBERSHIP FEE' }),
        doordash(3, '2026-01-10', 2_450),
        doordash(3, '2026-01-22', 3_100), // a second order the same month counts once
        doordash(3, '2026-03-05', 1_800, 'DD *DOORDASH KFC'),
        doordash(3, '2026-11-30', 4_200),
        doordash(3, '2025-12-04', 2_000), // before the 12-month window
        doordash(3, '2026-02-01', -2_450), // a refund isn't a use
        row({ accountId: 1, kind: 'expense', cents: 9_900, description: 'ANNUAL MEMBERSHIP FEE' }),
        doordash(1, '2026-12-02', 3_000),
      ],
      nameOf,
      window,
      (_, key) => (key === 'dashpass' ? true : null),
    );
    const of = (id: number) => Object.fromEntries(review.cards.find((c) => c.accountId === id)!.catalog!.benefits.map((b) => [b.key, b]));
    const csr = of(3);
    expect(csr.doordash!.months!.map((m) => m.month)).toEqual(['2026-01', '2026-02', '2026-03', '2026-04', '2026-05', '2026-06', '2026-07', '2026-08', '2026-09', '2026-10', '2026-11', '2026-12']);
    expect(csr.doordash!.months!.filter((m) => m.used).map((m) => m.month)).toEqual(['2026-01', '2026-03', '2026-11']);
    // $35 for each of the 3 months, not the whole $420 a year.
    expect(csr.doordash).toMatchObject({ status: 'partly', valueCents: 10_500, faceCents: 42_000, toggle: false, lastMatchedDate: '2026-11-30' });
    expect(csr.dashpass).toMatchObject({ status: 'using', valueCents: 12_000, months: null });
    // Southwest Plus: $10 a month.
    expect(of(1).doordash).toMatchObject({ status: 'partly', valueCents: 1_000, faceCents: 12_000 });
    expect(of(1).doordash!.months!.filter((m) => m.used).map((m) => m.month)).toEqual(['2026-12']);
  });

  it('tracks Lyft and Instacart month by month too, not counting the Instacart+ fee as a use', () => {
    const sw = { id: 1, name: 'CREDIT CARD', institutionName: 'Chase' };
    const spend = (accountId: number, date: string, merchant: string, description = '') => row({ accountId, kind: 'expense', cents: 2_500, merchant, description, date });
    const review = reviewCards(
      [reserve, sw],
      [
        row({ accountId: 3, kind: 'expense', cents: 79_500, description: 'ANNUAL MEMBERSHIP FEE' }),
        spend(3, '2026-04-03', 'Lyft', 'LYFT *RIDE SAT 4PM'),
        spend(3, '2026-04-20', 'Lyft', 'LYFT *RIDE MON 8AM'),
        spend(3, '2026-09-11', 'Lyft', 'LYFT *RIDE FRI 6PM'),
        spend(3, '2026-10-01', 'Flyfish Sushi'), // not Lyft
        row({ accountId: 1, kind: 'expense', cents: 9_900, description: 'ANNUAL MEMBERSHIP FEE' }),
        spend(1, '2026-05-14', 'Instacart', 'INSTACART*SUBSCRIPTION MEMBERSHIP'),
        spend(1, '2026-06-02', 'Instacart', 'IC* INSTACART'),
        spend(1, '2026-08-19', 'H-E-B', 'INSTACART H-E-B'),
      ],
      nameOf,
      window,
      (_, key) => (key === 'lyft' || key === 'instacart' ? false : null),
    );
    const of = (id: number) => Object.fromEntries(review.cards.find((c) => c.accountId === id)!.catalog!.benefits.map((b) => [b.key, b]));
    const lyft = of(3).lyft!;
    expect(lyft.months!.filter((m) => m.used).map((m) => m.month)).toEqual(['2026-04', '2026-09']);
    expect(lyft).toMatchObject({ status: 'partly', valueCents: 2_000, faceCents: 12_000, toggle: false });
    const instacart = of(1).instacart!;
    expect(instacart.months!.filter((m) => m.used).map((m) => m.month)).toEqual(['2026-06', '2026-08']);
    expect(instacart).toMatchObject({ status: 'partly', valueCents: 2_000, toggle: false });
  });

  it('counts a monthly credit fully when every one of the 12 months was used', () => {
    const months = ['01', '02', '03', '04', '05', '06', '07', '08', '09', '10', '11', '12'];
    const review = reviewCards(
      [{ ...reserve, cardProduct: 'sapphire_reserve' }],
      months.map((m) => row({ accountId: 3, kind: 'expense', cents: 2_000, merchant: 'DOORDASH*BURGER', date: `2026-${m}-01` })),
      nameOf,
      window,
    );
    const dd = review.cards[0]!.catalog!.benefits.find((b) => b.key === 'doordash')!;
    expect(dd).toMatchObject({ status: 'used', valueCents: 42_000 });
  });

  it('leaves cards it doesn’t know to the card-benefit total', () => {
    const other = { id: 20, name: 'Mystery Card', institutionName: 'Bank', cardProduct: 'other' };
    const c = reviewCards([other], [benefit(20, 4_000, 'CASH BACK')], nameOf, window).cards[0]!;
    expect(c.catalog).toBeNull();
    expect(c.valueCents).toBe(4_000);
  });
});

describe('lastTwelveMonths', () => {
  it('crosses the year', () => {
    expect(lastTwelveMonths('2026-03-15')).toEqual(['2025-04', '2025-05', '2025-06', '2025-07', '2025-08', '2025-09', '2025-10', '2025-11', '2025-12', '2026-01', '2026-02', '2026-03']);
  });
});

describe('the list Tally ships with', () => {
  // The shared card list (CARD_DATA_REPO) is what's kept current each month; this list is only the
  // start, and what a Tally with the shared list turned off uses. It must still pass the same checks.
  it('passes the shared card list’s checks, so it can seed that list', () => {
    const shared = readSharedFile(writeSharedFile(CARD_PRODUCTS.map(toData), '2026-12-04'));
    expect(shared.skipped).toEqual([]);
    expect(shared.cards.map((c) => c.key).sort()).toEqual(CARD_PRODUCTS.map((p) => p.key).sort());
  });
});
