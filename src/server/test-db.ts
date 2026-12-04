import { openLocalDb } from '@/db';

/** A fresh in-memory database with the starter categories. */
export const testDb = () => openLocalDb();
