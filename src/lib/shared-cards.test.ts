import { describe, expect, it } from 'vitest';
import { CARD_PRODUCTS } from './card-catalog';
import { toData } from './card-product-data';
import { cardRequestUrl, DEFAULT_CARD_DATA_REPO, readSharedFile, sharedFileUrl, sharedRepo, writeSharedFile } from './shared-cards';

const reserve = toData(CARD_PRODUCTS.find((p) => p.key === 'sapphire_reserve')!);
const venture = toData(CARD_PRODUCTS.find((p) => p.key === 'venture_x')!);
const file = (cards: unknown[], extra: Record<string, unknown> = {}) => JSON.stringify({ version: 1, updatedOn: '2026-12-04', cards, ...extra });

describe('reading the shared card list', () => {
  it('keeps every card that passes Tally’s checks and says why the others were left out', () => {
    const bad = { ...venture, key: 'bad_card', annualFeeCents: -1 };
    const shared = readSharedFile(file([reserve, bad, { ...reserve }, 'junk']));
    expect(shared.cards.map((c) => c.key)).toEqual(['sapphire_reserve']);
    expect(shared.skipped).toEqual([expect.stringMatching(/^bad_card: annualFeeCents/), 'sapphire_reserve: the key is used twice', expect.stringMatching(/^card 4: /)]);
    expect(shared.updatedOn).toBe('2026-12-04');
  });

  it('refuses a file that isn’t the shared list at all, rather than emptying Tally’s cards', () => {
    expect(() => readSharedFile('<html>')).toThrow(/valid JSON/);
    expect(() => readSharedFile(file([reserve], { version: 2 }))).toThrow(/shape Tally reads \(version/);
    expect(() => readSharedFile(file([]))).toThrow(/no cards/);
    expect(() => readSharedFile(file([{ ...reserve, annualFeeCents: 'x' }]))).toThrow(/no cards/);
    expect(() => readSharedFile(' '.repeat(2_000_001))).toThrow(/too big/);
  });

  it('writes cards sorted by key, and reads back the same', () => {
    const text = writeSharedFile([venture, reserve], '2026-12-04');
    expect(readSharedFile(text).cards.map((c) => c.key)).toEqual(['sapphire_reserve', 'venture_x']);
    expect(readSharedFile(text).cards[1]).toEqual(venture);
    expect(text.endsWith('}\n')).toBe(true);
  });
});

describe('where the shared list lives', () => {
  it('uses CARD_DATA_REPO, “off” turns it off, and anything odd falls back to the default', () => {
    expect(sharedRepo(undefined)).toBe(DEFAULT_CARD_DATA_REPO);
    expect(sharedRepo('me/my-cards')).toBe('me/my-cards');
    expect(sharedRepo(' OFF ')).toBeNull();
    expect(sharedRepo('https://evil.example/x')).toBe(DEFAULT_CARD_DATA_REPO);
    expect(sharedFileUrl('me/my-cards')).toBe('https://raw.githubusercontent.com/me/my-cards/main/cards.json');
  });

  it('a card request carries only the card’s name', () => {
    const url = new URL(cardRequestUrl('me/my-cards', '  Amex Gold Card '));
    expect(url.origin + url.pathname).toBe('https://github.com/me/my-cards/issues/new');
    expect(url.searchParams.get('title')).toBe('Add card: Amex Gold Card');
    expect(url.searchParams.get('labels')).toBe('card-request');
    expect(url.searchParams.get('body')).toContain('**Amex Gold Card**');
    expect(new URL(cardRequestUrl('me/my-cards', 'X', 'fix')).searchParams.get('title')).toBe('Fix card: X');
  });
});
