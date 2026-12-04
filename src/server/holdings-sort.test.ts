import { describe, expect, it } from 'vitest';
import { user } from '@/db/schema';
import { getHoldingsSort, getPhoneNumber, setHoldingsSort, setPhoneNumber } from './mutations';
import { testDb } from './test-db';

describe('holdings sort preference', () => {
  it('is saved per person and keeps their other settings', async () => {
    const db = await testDb();
    await db.insert(user).values([
      { id: 'A', name: 'A', email: 'a@x.test' },
      { id: 'B', name: 'B', email: 'b@x.test' },
    ]);
    expect(await getHoldingsSort(db, 'A')).toEqual({ key: 'value', dir: 'desc' });

    await setPhoneNumber(db, 'A', '4155550123');
    await setHoldingsSort(db, 'A', { key: 'gainPct', dir: 'asc' });
    await setHoldingsSort(db, 'B', { key: 'name', dir: 'asc' });
    await setHoldingsSort(db, 'A', { key: 'gain', dir: 'desc' });

    expect(await getHoldingsSort(db, 'A')).toEqual({ key: 'gain', dir: 'desc' });
    expect(await getHoldingsSort(db, 'B')).toEqual({ key: 'name', dir: 'asc' });
    expect(await getPhoneNumber(db, 'A')).toBe('+14155550123');
  });
});
