/**
 * Fills in what Tally is missing from another finance app's transaction export, on the LOCAL
 * database (.data/db). Prints a dry run unless --apply is given. Stop the dev server first.
 *
 *   npx tsx scripts/import-report.ts ~/Downloads/Transactions.csv            dry run
 *   npx tsx scripts/import-report.ts ~/Downloads/Transactions.csv --apply    add the missing rows
 *   npx tsx scripts/import-report.ts ~/Downloads/Transactions.csv --in-range also fill dates Plaid covers
 *
 * For production, use Settings → Fill gaps from a report (signed in), which shows the same dry run.
 */
import { readFileSync } from 'node:fs';

if (process.env.DATABASE_URL) {
  console.error('DATABASE_URL is set. This script only writes to the local database; use Settings → Fill gaps from a report.');
  process.exit(1);
}
const file = process.argv[2];
if (!file) {
  console.error('Usage: npx tsx scripts/import-report.ts <export.csv> [--apply] [--in-range]');
  process.exit(1);
}
const apply = process.argv.includes('--apply');
const includeInRange = process.argv.includes('--in-range');

const { getDb } = await import('../src/db');
const { planReportImport, applyReportImport } = await import('../src/server/report-import');
const db = await getDb();
const text = readFileSync(file, 'utf8');
const plan = apply ? (await applyReportImport(db, text, { includeInRange })).plan : await planReportImport(db, text, { includeInRange });

const usd = (c: number) => (c / 100).toLocaleString('en-US', { style: 'currency', currency: 'USD' });
console.log(`${plan.total} rows, ${plan.from} to ${plan.to}${plan.unreadable ? `, ${plan.unreadable} unreadable` : ''}\n`);
console.table(
  plan.accounts.map((a) => ({
    account: a.account,
    rows: a.rows,
    into: a.target === 'skip' ? '(skip)' : a.target === 'new' ? `new: ${a.targetName}` : `${a.targetName}${a.connected ? ' (Plaid)' : ''}`,
    loaded: a.alreadyLoaded,
    inTally: a.matched,
    inPlaidRange: a.inRange,
    pending: a.pending,
    add: a.add,
    dates: a.add ? `${a.addFrom} – ${a.addTo}` : '',
  })),
);
console.log(`\n${apply ? 'Added' : 'Would add'} ${plan.add} transactions.`);
if (plan.unmapped.length) console.log('Left for Review (no Tally category):', plan.unmapped.map((u) => `${u.category} ×${u.count}`).join(', '));
for (const o of plan.overlaps)
  console.log(`Covers ${o.count} ${o.kind === 'income' ? 'deposit(s)' : 'payment(s)'} Tally estimates from "${o.name}" (${usd(o.cents)}); the estimates step aside.`);
process.exit(0);
