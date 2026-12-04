import { describe, expect, it } from 'vitest';
import { CARD_PRODUCTS } from './card-catalog';
import { toData } from './card-product-data';
import { buildLookupPrompt, patternFromWords, readLookup } from './card-research';

const answer = (over: Record<string, unknown> = {}) =>
  JSON.stringify({
    name: 'Chase Freedom Unlimited',
    issuer: 'Chase',
    annualFeeDollars: 0,
    nameWords: ['Freedom Unlimited'],
    pointValueCents: 1,
    pointsLabel: 'points',
    baseRate: 1.5,
    earn: [
      { label: 'Dining', rate: 3, tallyCategories: ['Restaurants', 'Made up'], merchantWords: [] },
      { label: 'Lyft', rate: 5, tallyCategories: [], merchantWords: ['Lyft'] },
      { label: 'Nothing to match', rate: 2 },
    ],
    benefits: [
      {
        key: 'dashpass',
        name: 'DashPass',
        yearlyValueDollars: 120,
        statementCreditWords: [],
        leavesNoTransaction: true,
        resets: 'Membership',
        howToUse: 'Activate DashPass.',
        endsOn: '2027-12-31',
        resetPeriod: 'none',
        mustActivate: true,
      },
      {
        name: 'Hotel credit (.*)',
        yearlyValueDollars: 50,
        statementCreditWords: ['HOTEL CREDIT (CHASE)'],
        resets: 'Each card anniversary',
        howToUse: 'Book a hotel on Chase Travel.',
        endsOn: 'soon',
        resetPeriod: 'anniversary',
      },
      { name: 'Anniversary bonus', yearlyValueDollars: 30, anniversaryPoints: 3000, resets: 'Each anniversary', howToUse: 'Automatic.' },
    ],
    alsoIncluded: ['Purchase protection'],
    announcedChanges: [
      { on: '2027-03-01', what: 'Dining drops to 2x.', watchOut: 'Use another card for dining after then.' },
      { on: '2026-01-01', what: 'Already happened.', watchOut: '-' },
    ],
    officialPages: ['https://creditcards.chase.com/cash-back-credit-cards/freedom/unlimited', 'not a url'],
    notes: ['Could not confirm the hotel credit.'],
    ...over,
  });

const opts = { key: 'chase_freedom_unlimited', today: '2026-12-04', categories: ['Restaurants', 'Groceries'] };

describe('reading a lookup', () => {
  it('turns Gemini’s dollars and words into a card Tally can check and save', () => {
    const { data, notes } = readLookup(`Here it is:\n\`\`\`json\n${answer()}\n\`\`\``, opts);
    expect(data).toMatchObject({ key: 'chase_freedom_unlimited', annualFeeCents: 0, baseRate: 1.5, nameMatch: 'Freedom Unlimited', institution: 'Chase', checkedOn: '2026-12-04' });
    // Only Tally's categories; a rule that would match nothing is left out.
    expect(data.earn).toEqual([
      { label: 'Dining', rate: 3, categories: ['Restaurants'] },
      { label: 'Lyft', rate: 5, text: 'Lyft' },
    ]);
    const [dash, hotel, bonus] = data.benefits;
    expect(dash).toEqual({ key: 'dashpass', name: 'DashPass', yearlyCents: 12_000, toggle: true, resets: 'Membership', how: 'Activate DashPass.', until: '2027-12-31', activate: true });
    // Words are escaped: Gemini can't write a pattern, only words to look for. A date that isn't one is dropped.
    expect(hotel).toMatchObject({ key: 'hotel_credit', match: 'HOTEL CREDIT \\(CHASE\\)', period: 'anniversary', yearlyCents: 5_000 });
    expect(hotel!.until).toBeUndefined();
    expect(new RegExp(hotel!.match!, 'i').test('chase hotel credit (chase) applied')).toBe(true);
    expect(bonus).toMatchObject({ anniversaryPoints: 3000, yearlyCents: 3_000 });
    expect(bonus!.toggle).toBeUndefined();
    expect(data.changes).toEqual([{ key: '2027_03_01_dining_drops_to_2x', on: '2027-03-01', what: 'Dining drops to 2x.', watchOut: 'Use another card for dining after then.' }]);
    expect(data.sources).toEqual(['https://creditcards.chase.com/cash-back-credit-cards/freedom/unlimited']);
    expect(notes).toEqual(['Could not confirm the hotel credit.']);
  });

  it('refuses answers that aren’t a card or fail Tally’s checks', () => {
    expect(() => readLookup('Sorry, I could not find that card.', opts)).toThrow(/no card/);
    expect(() => readLookup('{"name": "x"}', opts)).toThrow(/missing parts/);
    expect(() => readLookup(answer({ annualFeeDollars: 50_000 }), opts)).toThrow(/didn’t pass Tally’s checks \(annualFeeCents/);
  });

  it('keeps Tally’s own patterns and keys on a re-check', () => {
    const current = toData(CARD_PRODUCTS.find((p) => p.key === 'venture_x')!);
    const prompt = buildLookupPrompt({ name: current.name, current, today: '2027-01-01', categories: ['Travel'] });
    expect(prompt).toContain('Today is 2027-01-01');
    expect(prompt).toContain('"key": "travel_credit"');
    expect(prompt).toContain('only from this list: Travel');
    const { data } = readLookup(answer({ name: current.name, nameWords: [] }), { ...opts, key: 'venture_x', current });
    expect(data.institution).toBe(current.institution);
    expect(data.nameMatch).toBe(current.nameMatch);
    expect(patternFromWords(['a', 'Lyft', 'Lyft', ' Uber '])).toBe('Lyft|Uber');
  });
});
