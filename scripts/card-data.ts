/**
 * The shared card list's file (`cards.json` in the CARD_DATA_REPO repo).
 *
 *   pnpm cards check <file>    Checks every card with Tally's own rules; exits 1 if any card fails.
 *   pnpm cards export <file>   Writes the list Tally ships with in the shared file's shape (a start).
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { CARD_PRODUCTS } from '../src/lib/card-catalog';
import { toData } from '../src/lib/card-product-data';
import { readSharedFile, writeSharedFile } from '../src/lib/shared-cards';

const [command, file] = process.argv.slice(2);

if (command === 'check' && file) {
  try {
    const shared = readSharedFile(readFileSync(file, 'utf8'));
    for (const card of shared.cards) console.log(`ok    ${card.key}  ${card.name}  (checked ${card.checkedOn})`);
    for (const why of shared.skipped) console.log(`FAIL  ${why}`);
    console.log(`${shared.cards.length} cards pass, ${shared.skipped.length} fail. File dated ${shared.updatedOn}.`);
    process.exit(shared.skipped.length > 0 ? 1 : 0);
  } catch (error) {
    console.error(`FAIL  ${error instanceof Error ? error.message : String(error)}`);
    process.exit(1);
  }
} else if (command === 'export' && file) {
  const cards = CARD_PRODUCTS.map(toData);
  const updatedOn = cards.map((c) => c.checkedOn).sort().at(-1)!;
  writeFileSync(file, writeSharedFile(cards, updatedOn));
  console.log(`Wrote ${cards.length} cards to ${file}.`);
} else {
  console.error('Usage: pnpm cards check <file> | pnpm cards export <file>');
  process.exit(2);
}
