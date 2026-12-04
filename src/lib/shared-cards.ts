/**
 * The shared card list (Card fees vs. benefits): one public JSON file of card terms that a scheduled
 * Claude Code task keeps current, which every Tally downloads. This reads and checks the file; a card
 * that fails Tally's checks is skipped on its own, so one bad entry never blocks the rest.
 */
import { z } from 'zod';
import { cardProductSchema, type CardProductData } from './card-product-data';

export const SHARED_FILE_VERSION = 1;
/** Bigger than any honest card list, small enough that a wrong URL can't fill the database. */
export const SHARED_MAX_BYTES = 2_000_000;
export const SHARED_MAX_CARDS = 500;
export const DEFAULT_CARD_DATA_REPO = 'thaoninh/tally-card-data';

const fileSchema = z.object({
  version: z.literal(SHARED_FILE_VERSION),
  updatedOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  cards: z.array(z.unknown()).max(SHARED_MAX_CARDS),
});

export type SharedFile = { updatedOn: string; cards: CardProductData[]; skipped: string[] };

/** Reads the shared file. Throws when the file itself is wrong; a single bad card is only skipped. */
export function readSharedFile(text: string): SharedFile {
  if (text.length > SHARED_MAX_BYTES) throw new Error('The shared card list is too big.');
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    throw new Error('The shared card list isn’t valid JSON.');
  }
  const file = fileSchema.safeParse(json);
  if (!file.success) throw new Error(`The shared card list isn’t in a shape Tally reads (${file.error.issues[0]?.path.join('.') || 'file'}: ${file.error.issues[0]?.message}).`);
  const cards: CardProductData[] = [];
  const skipped: string[] = [];
  const seen = new Set<string>();
  file.data.cards.forEach((raw, i) => {
    const parsed = cardProductSchema.safeParse(raw);
    const label = (raw as { key?: unknown })?.key;
    const name = typeof label === 'string' ? label : `card ${i + 1}`;
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      skipped.push(`${name}: ${issue?.path.join('.') || 'card'} ${issue?.message ?? 'is not valid'}`);
    } else if (seen.has(parsed.data.key) || parsed.data.key === 'other') {
      skipped.push(`${name}: the key is used twice`);
    } else {
      seen.add(parsed.data.key);
      cards.push(parsed.data);
    }
  });
  if (cards.length === 0) throw new Error('The shared card list has no cards Tally can use.');
  return { updatedOn: file.data.updatedOn, cards, skipped };
}

/** The file as the shared repo keeps it: newest check date, cards sorted by key so diffs stay small. */
export function writeSharedFile(cards: CardProductData[], updatedOn: string): string {
  const sorted = [...cards].sort((a, b) => a.key.localeCompare(b.key));
  return `${JSON.stringify({ version: SHARED_FILE_VERSION, updatedOn, cards: sorted }, null, 2)}\n`;
}

/** `CARD_DATA_REPO`: "owner/name" on GitHub, or "off". Anything else falls back to the default. */
export function sharedRepo(value: string | undefined): string | null {
  const v = (value ?? '').trim();
  if (v.toLowerCase() === 'off') return null;
  return /^[A-Za-z0-9-]+\/[A-Za-z0-9._-]+$/.test(v) ? v : DEFAULT_CARD_DATA_REPO;
}

export const sharedFileUrl = (repo: string) => `https://raw.githubusercontent.com/${repo}/main/cards.json`;

/** A GitHub issue, filled in, asking for a card to be added or fixed. Only the card's name goes in it. */
export function cardRequestUrl(repo: string, name: string, kind: 'add' | 'fix' = 'add'): string {
  const card = name.trim().slice(0, 80);
  const title = `${kind === 'add' ? 'Add' : 'Fix'} card: ${card}`;
  const body = (
    kind === 'add'
      ? [`Please add **${card}** to the shared card list.`, '', 'Issuer (if you know it):', 'Link to the card’s official page (if you have it):']
      : [`Something about **${card}** in the shared card list is wrong or missing:`, '', 'What it should be:', 'Link that shows it (the issuer’s page if you have it):']
  ).join('\n');
  return `https://github.com/${repo}/issues/new?${new URLSearchParams({ title, body, labels: 'card-request' })}`;
}
