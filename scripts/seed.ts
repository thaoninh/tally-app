/**
 * Fills the local database (.data/db) with a year of made-up household data and a demo sign-in,
 * so you can try the app without connecting a bank. Refuses to run against DATABASE_URL.
 *
 *   pnpm seed            add demo data to an empty local database
 *   pnpm seed --reset    delete the local database first
 */
import { rmSync } from 'node:fs';
import path from 'node:path';
import { sql } from 'drizzle-orm';

if (process.env.DATABASE_URL) {
  console.error('DATABASE_URL is set. The demo seed only writes to the local database.');
  process.exit(1);
}
const dataDir = path.join(process.cwd(), '.data', 'db');
if (process.argv.includes('--reset')) rmSync(dataDir, { recursive: true, force: true });

const { getDb } = await import('../src/db');
const schema = await import('../src/db/schema');
const { getAuth } = await import('../src/server/auth');
const { todayIso } = await import('../src/lib/format');

const db = await getDb();
const [existing] = await db.select({ n: sql<number>`count(*)::int` }).from(schema.accounts);
if ((existing?.n ?? 0) > 0) {
  console.log('The local database already has accounts. Run `pnpm seed --reset` to start over.');
  process.exit(0);
}

const DEMO_EMAIL = 'demo@tally.local';
const auth = await getAuth();
await auth.api.signUpEmail({ body: { email: DEMO_EMAIL, password: 'tally-demo-1234', name: 'Alex Demo' } });

let seed = 42;
const rand = () => {
  seed = (seed * 1664525 + 1013904223) % 4294967296;
  return seed / 4294967296;
};
const between = (min: number, max: number) => Math.round(min + rand() * (max - min));
const pick = <T,>(list: T[]): T => list[Math.floor(rand() * list.length)]!;

const today = todayIso();
const addDays = (iso: string, days: number) => {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
};

// A new Tally starts with one property; the demo household has a second rental.
const { addProperty } = await import('../src/db/defaults');
await addProperty(db, 'Property 2', 101);

const categoryRows = await db.select().from(schema.categories);
const cat = (name: string) => {
  // "Property 1/Rent" picks a type under an investment property.
  const [parentName, childName] = name.includes('/') ? name.split('/') : [null, name];
  const parent = parentName ? categoryRows.find((c) => c.name === parentName && c.kind === 'group') : null;
  const found = categoryRows.find(
    (c) => c.name === childName && (parent ? c.parentId === parent.id : c.parentId === null && c.kind !== 'group'),
  );
  if (!found) throw new Error(`Missing category ${name}`);
  return found.id;
};

type NewAccount = typeof schema.accounts.$inferInsert;
const accountDefs: (NewAccount & { key: string })[] = [
  { key: 'checking', name: 'Everyday Checking', type: 'checking', institutionName: 'Demo Bank', mask: '4821', balanceCents: 0 },
  { key: 'savings', name: 'High-Yield Savings', type: 'savings', institutionName: 'Demo Bank', mask: '9930', balanceCents: 3_850_000 },
  { key: 'travel', name: 'Travel Rewards Card', type: 'credit_card', institutionName: 'Demo Bank', mask: '1107', balanceCents: 0, limitCents: 2_500_000 },
  { key: 'dining', name: 'Dining Card', type: 'credit_card', institutionName: 'Demo Card Co.', mask: '3005', balanceCents: 0, limitCents: 1_500_000 },
  { key: 'brokerage', name: 'Individual Brokerage', type: 'investment', institutionName: 'Fidelity', mask: '7712', balanceCents: 0 },
  { key: 'ira', name: 'Roth IRA', type: 'retirement', institutionName: 'Schwab', mask: '4410', balanceCents: 0 },
  { key: 'k401', name: '401(k)', type: 'retirement', institutionName: 'Fidelity', mask: '0401', balanceCents: 0 },
  { key: 'mortgage', name: 'Rental Property Mortgage', type: 'loan', institutionName: 'Demo Mortgage', mask: '5520', balanceCents: -28_450_000 },
];
const ids = new Map<string, number>();
for (const { key, ...values } of accountDefs) {
  const [row] = await db.insert(schema.accounts).values({ ...values, balanceUpdatedAt: new Date() }).returning({ id: schema.accounts.id });
  ids.set(key, row!.id);
}
const id = (key: string) => ids.get(key)!;

type Tx = typeof schema.transactions.$inferInsert;
const rows: Tx[] = [];
const add = (account: string, date: string, cents: number, name: string, merchant: string | null, category: string | null, by: 'auto' | 'rule' | 'user' | null = 'auto') =>
  rows.push({ accountId: id(account), date, amountCents: cents, name, merchant, categoryId: category ? cat(category) : null, categorizedBy: category ? by : null });

const start = addDays(today, -364);
for (let i = 0; i <= 364; i += 1) {
  const date = addDays(start, i);
  const day = Number(date.slice(8, 10));
  const month = Number(date.slice(5, 7));
  if (day === 1 || day === 15) add('checking', date, 425_000, 'NORTHWIND LABS PAYROLL PPD', 'Northwind Labs', 'Paycheck');
  if (day === 15 && month === 3) add('checking', date, 900_000, 'NORTHWIND LABS BONUS PPD', 'Northwind Labs', 'Bonus');
  if (day === 3) add('checking', date, 240_000, 'Zelle from Jane Tenant', null, 'Property 1/Rent', 'rule');
  if (day === 5) add('checking', date, -165_000, 'DEMO MORTGAGE RENTAL LOAN', 'Demo Mortgage', 'Property 1/Mortgage');
  if (day === 6) add('checking', date, -24_000, 'CEDAR PROPERTY MGMT', 'Cedar Property Management', 'Property 1/Property management');
  if (day === 4) add('checking', date, 195_000, 'Zelle from Sam Renter', null, 'Property 2/Rent', 'rule');
  if (day === 7) add('checking', date, -138_000, 'LAKESIDE MORTGAGE CO', 'Lakeside Mortgage', 'Property 2/Mortgage');
  if (day === 22 && rand() < 0.25) add('travel', date, -between(8_000, 40_000), 'QUICK PLUMBING', 'Quick Plumbing', 'Property 2/Repairs & maintenance');
  if (day === 2) add('checking', date, -290_000, 'HOME MORTGAGE PAYMENT', 'Home Mortgage', 'Mortgage & rent');
  if (day === 10 && month % 3 === 1) add('checking', date, -36_000, 'LAKEVIEW HOA DUES', 'Lakeview HOA', 'Property 1/Insurance & HOA');
  if (day === 11 && (month === 4 || month === 12)) add('checking', date, -310_000, 'COUNTY TAX COLLECTOR', 'County Treasurer', 'Property 1/Property tax');
  if (day === 18 && rand() < 0.3) add('travel', date, -between(12_000, 85_000), 'HANDY FIX REPAIRS', 'Handy Fix Repairs', 'Property 1/Repairs & maintenance');
  if (day === 8) add('checking', date, -between(11_000, 19_000), 'CITY POWER & LIGHT', 'City Power & Light', 'Utilities');
  if (day === 12) add('travel', date, -8_999, 'FIBERNET INTERNET', 'FiberNet', 'Phone & internet');
  if (day === 20) add('travel', date, -1_549, 'STREAMLY', 'Streamly', 'Subscriptions');
  if (day === 9) add('travel', date, -5_900, 'PIXELWORKS SOFTWARE', 'Pixelworks', 'Software & tools');
  if (day === 14) add('travel', date, -2_000, 'CLOUDHOST PRO', 'CloudHost', 'Software & tools');
  if (rand() < 0.04) add('travel', date, -between(4_000, 16_000), 'HARBOR GRILL', 'Harbor Grill', 'Business meals');
  if (day === 21 && rand() < 0.5) add('travel', date, -between(2_500, 9_000), 'PAPER TRAIL SUPPLIES', 'Paper Trail', 'Office & supplies');
  // Yearly card fees, for Accounts → Fees vs. benefits (bug #34).
  if (day === 1 && month === 2) add('travel', date, -55_000, 'ANNUAL MEMBERSHIP FEE', null, null);
  if (day === 1 && month === 8) add('dining', date, -9_500, 'ANNUAL FEE', null, null);
  if (day === 7) add('dining', date, 1_000, 'DINING CREDIT', null, 'Statement credit');
  if (day === 16) add('travel', date, 1_500, 'Rideshare Statement Credit', null, 'Statement credit');
  if (day === 3 && month === 5) add('travel', date, 30_000, 'TRAVEL CREDIT $300/YEAR', null, 'Statement credit');
  if (day === 25 && month % 3 === 0) add('travel', date, 15_000, 'POINTS REDEMPTION TRAVEL CREDIT', null, 'Points redemption');
  if (day === 27) add('dining', date, between(1_800, 4_200), 'CASH BACK REWARD', null, 'Cash back');
  if (rand() < 0.3) add('dining', date, -between(3_500, 18_000), 'FRESH MARKET', 'Fresh Market', 'Groceries');
  if (rand() < 0.25) add('dining', date, -between(1_800, 9_500), pick(['JUNIPER KITCHEN', 'TAQUERIA SOL', 'NOODLE HOUSE']), null, 'Restaurants');
  if (rand() < 0.35) add('dining', date, -between(450, 900), 'BLUE FERN COFFEE', 'Blue Fern Coffee', 'Coffee');
  if (rand() < 0.12) add('travel', date, -between(3_500, 7_000), 'NORTHLINE FUEL', 'Northline Fuel', 'Gas & car');
  if (rand() < 0.12) add('travel', date, -between(1_500, 22_000), 'EVERYDAY MART', 'Everyday Mart', 'Shopping');
  if (day === 26) {
    add('checking', date, -between(250_000, 420_000), 'PAYMENT TO TRAVEL CARD', null, 'Credit card payment');
    add('checking', date, -between(90_000, 180_000), 'PAYMENT TO DINING CARD', null, 'Credit card payment');
  }
  if (day === 28) add('checking', date, -100_000, 'TRANSFER TO BROKERAGE', null, 'Investment contribution');
}
// A few recent ones for the Review queue.
add('checking', addDays(today, -1), -18_500, 'VENMO PAYMENT 1029384', 'Venmo', null);
add('travel', addDays(today, -2), -6_420, 'SQ *MAPLE STREET BAKERY', 'Maple Street Bakery', null);
add('checking', addDays(today, -3), 32_000, 'MOBILE DEPOSIT', null, null);
add('travel', addDays(today, -4), -12_900, 'AMZN MKTP US', 'Amazon', null);
add('dining', addDays(today, -5), -4_350, 'HARDWARE DEPOT #221', 'Hardware Depot', null);

for (let i = 0; i < rows.length; i += 500) await db.insert(schema.transactions).values(rows.slice(i, i + 500));
await db.insert(schema.rules).values([
  { match: 'Zelle from Jane Tenant', categoryId: cat('Property 1/Rent') },
  { match: 'Zelle from Sam Renter', categoryId: cat('Property 2/Rent') },
]);

// Card and checking balances from their activity.
const sumFor = (key: string) => rows.filter((r) => r.accountId === id(key)).reduce((s, r) => s + r.amountCents, 0);
const balances: Record<string, number> = {
  checking: 1_240_000 + Math.round(sumFor('checking') * 0.02),
  travel: -between(180_000, 320_000),
  dining: -between(60_000, 140_000),
};

// Holdings.
const securityDefs = [
  { id: 'VTI', name: 'Total Stock Market ETF', type: 'etf', price: 291.4 },
  { id: 'FXAIX', name: '500 Index Fund', type: 'mutual fund', price: 214.86 },
  { id: 'AAPL', name: 'Apple Inc.', type: 'equity', price: 231.5 },
  { id: 'MSFT', name: 'Microsoft Corp.', type: 'equity', price: 418.2 },
  { id: 'BND', name: 'Total Bond Market ETF', type: 'etf', price: 72.35 },
  { id: 'TDF', name: 'Target Date 2050 Fund', type: 'mutual fund', price: 58.12 },
  { id: 'SPAXX', name: 'Government Money Market', type: 'cash', price: 1 },
];
const secIds = new Map<string, number>();
for (const s of securityDefs) {
  const [row] = await db
    .insert(schema.securities)
    .values({ plaidSecurityId: `demo:${s.id}`, ticker: s.id, name: s.name, type: s.type, isCash: s.type === 'cash' })
    .returning({ id: schema.securities.id });
  secIds.set(s.id, row!.id);
}
const positions: [string, string, number, number][] = [
  ['brokerage', 'VTI', 62.9, 0.72],
  ['brokerage', 'AAPL', 15.5, 0.55],
  ['brokerage', 'MSFT', 6.7, 0.81],
  ['brokerage', 'BND', 55, 1.04],
  ['brokerage', 'SPAXX', 1593.99, 1],
  ['ira', 'FXAIX', 210.4, 0.66],
  ['ira', 'VTI', 40, 0.8],
  ['k401', 'TDF', 3120.5, 0.74],
];
const invested = new Map<string, number>();
for (const [account, ticker, quantity, costRatio] of positions) {
  const s = securityDefs.find((x) => x.id === ticker)!;
  const value = Math.round(quantity * s.price * 100);
  invested.set(account, (invested.get(account) ?? 0) + value);
  await db.insert(schema.holdings).values({
    accountId: id(account),
    securityId: secIds.get(ticker)!,
    quantity,
    price: s.price,
    priceDate: addDays(today, -1),
    valueCents: value,
    costBasisCents: s.type === 'cash' ? null : Math.round(value * costRatio),
  });
}
for (const [account, value] of invested) balances[account] = value;
balances.savings = 3_850_000;
balances.mortgage = -28_450_000;

// Balances today, and a year of month-end history that trends toward them.
for (const [key, cents] of Object.entries(balances)) {
  await db.update(schema.accounts).set({ balanceCents: cents }).where(sql`id = ${id(key)}`);
  for (let m = 12; m >= 0; m -= 1) {
    const d = new Date(`${today}T00:00:00Z`);
    d.setUTCDate(1);
    d.setUTCMonth(d.getUTCMonth() - m + 1);
    d.setUTCDate(0);
    const date = m === 0 ? today : d.toISOString().slice(0, 10);
    const growth = cents > 0 && (key === 'brokerage' || key === 'ira' || key === 'k401') ? 1 - m * 0.012 + (rand() - 0.5) * 0.02 : 1 - m * 0.004;
    const value = m === 0 ? cents : key === 'mortgage' ? cents - m * 32_000 : Math.round(cents * growth);
    await db.insert(schema.balanceHistory).values({ accountId: id(key), date, balanceCents: value }).onConflictDoNothing();
  }
}

console.log(`Demo data ready: ${rows.length} transactions, ${positions.length} holdings.`);
console.log(`Sign in at http://localhost:3000 as ${DEMO_EMAIL}.`);
process.exit(0);
