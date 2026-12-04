import { mkdirSync } from 'node:fs';
import path from 'node:path';
import type { PgDatabase, PgQueryResultHKT } from 'drizzle-orm/pg-core';
// An installer copy (bug #34) works out its secrets from TALLY_SETUP_KEY before anything reads them.
import '../server/setup-key';
import { loadAppConfig } from '../server/app-config';
import { ensureSelfHostKeys } from '../server/self-host';
import { ensureDefaultCategories } from './defaults';
import * as schema from './schema';

export type Db = PgDatabase<PgQueryResultHKT, typeof schema>;

const MIGRATIONS = path.join(process.cwd(), 'drizzle');

/** An in-process Postgres (PGlite). Used locally and in tests; no server or setup needed. */
export async function openLocalDb(dataDir?: string): Promise<Db> {
  const { PGlite } = await import('@electric-sql/pglite');
  const { drizzle } = await import('drizzle-orm/pglite');
  const { migrate } = await import('drizzle-orm/pglite/migrator');
  if (dataDir) mkdirSync(dataDir, { recursive: true, mode: 0o700 });
  const client = new PGlite(dataDir);
  const db = drizzle(client, { schema });
  await migrate(db, { migrationsFolder: MIGRATIONS });
  await ensureDefaultCategories(db as unknown as Db);
  return db as unknown as Db;
}

async function openNeon(url: string): Promise<Db> {
  const { Pool } = await import('@neondatabase/serverless');
  const { drizzle } = await import('drizzle-orm/neon-serverless');
  const { migrate } = await import('drizzle-orm/neon-serverless/migrator');
  const db = drizzle(new Pool({ connectionString: url }), { schema });
  await migrate(db, { migrationsFolder: MIGRATIONS });
  await ensureDefaultCategories(db as unknown as Db);
  return db as unknown as Db;
}

const globalForDb = globalThis as unknown as { tallyDb?: Promise<Db> };

/**
 * The app's database: Neon when DATABASE_URL is set, otherwise a local database in .data/. Also
 * brings in the settings an installer copy keeps in the database (`app_config`), at most every
 * 30 seconds, so they're in process.env before anything reads them.
 */
export async function getDb(): Promise<Db> {
  globalForDb.tallyDb ??= (process.env.DATABASE_URL
    ? openNeon(process.env.DATABASE_URL)
    : openLocalDb(path.join(process.cwd(), '.data', 'db'))
  ).then(async (db) => {
    await ensureSelfHostKeys(db);
    return db;
  });
  const db = await globalForDb.tallyDb;
  await loadAppConfig(db);
  return db;
}

export { schema };
