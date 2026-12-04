/** Brings the production database up to date before a deploy. Does nothing without DATABASE_URL. */
if (!process.env.DATABASE_URL) {
  console.log('No DATABASE_URL: skipping migrations.');
  process.exit(0);
}
const { getDb } = await import('../src/db');
await getDb();
console.log('Database is up to date.');
process.exit(0);
export {};
