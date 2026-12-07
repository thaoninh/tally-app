import { describe, expect, it } from 'vitest';
import { propertiesOf } from '@/lib/categories';
import { listCategories } from '@/server/data';
import { testDb } from '@/server/test-db';
import { addProperty } from './defaults';

describe('starter categories', () => {
  it('give a new Tally one business investment property, and more can be added', async () => {
    const db = await testDb();
    expect(propertiesOf(await listCategories(db)).map((p) => p.name)).toEqual(['Property 1']);
    await addProperty(db, 'Property 2', 101);
    expect(propertiesOf(await listCategories(db)).map((p) => p.name)).toEqual(['Property 1', 'Property 2']);
  });
});
