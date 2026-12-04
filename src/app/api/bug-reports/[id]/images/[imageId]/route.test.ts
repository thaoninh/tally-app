import { describe, expect, it, vi } from 'vitest';
import type { Db } from '@/db';
import { user } from '@/db/schema';
import { createBugReport, listBugReports } from '@/server/bugs';
import { testDb } from '@/server/test-db';
import { GET } from './route';

const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64').toString('base64');
const jpeg = Buffer.from('another image').toString('base64');

let db: Db;

vi.mock('@/server/auth', () => ({ currentUser: vi.fn(async () => ({ id: 'a' })) }));
vi.mock('@/db', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/db')>();
  return { ...actual, getDb: async () => db };
});

const get = (bugId: number, imageId: number) =>
  GET(new Request(`https://tally.test/api/bug-reports/${bugId}/images/${imageId}`), {
    params: Promise.resolve({ id: String(bugId), imageId: String(imageId) }),
  });

const imageIds = async (bugId: number) => (await listBugReports(db)).find((b) => b.id === bugId)!.imageIds;

/** A fresh database per test, opened inside the test so it gets the test timeout, not the shorter hook one. */
async function withUsers() {
  db = await testDb();
  await db.insert(user).values([
    { id: 'a', name: 'Amit', email: 'a@x.test' },
    { id: 'b', name: 'Sam', email: 'b@x.test' },
  ]);
}

describe('bug report image route', () => {
  it('serves a screenshot by id with a permanent cache lifetime', async () => {
    await withUsers();
    const bug = await createBugReport(db, 'a', { description: 'Mine', page: null, images: [{ data: png, type: 'image/png' }] });
    const [imageId] = await imageIds(bug);
    const response = await get(bug, imageId!);
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toContain('image/png');
    expect(response.headers.get('cache-control')).toContain('immutable');
    expect(Buffer.from(await response.arrayBuffer()).toString('base64')).toBe(png);
  });

  it('returns 404 for an image that belongs to another report', async () => {
    await withUsers();
    const mine = await createBugReport(db, 'a', { description: 'Mine', page: null, images: [{ data: png, type: 'image/png' }] });
    const theirs = await createBugReport(db, 'b', { description: 'Theirs', page: null, images: [{ data: jpeg, type: 'image/jpeg' }] });
    const [theirImageId] = await imageIds(theirs);
    const response = await get(mine, theirImageId!);
    expect(response.status).toBe(404);
    expect(response.headers.get('cache-control')).toBeNull();
  });
});
