import { describe, expect, it } from 'vitest';
import { user } from '@/db/schema';
import { bugFixCommand } from '@/lib/bugs';
import {
  addBugComment,
  bugImage,
  bugImageById,
  bugImages,
  createBugReport,
  deleteBugComment,
  deleteBugReport,
  listBugComments,
  listBugReports,
  setBugStatus,
  updateBugReport,
} from './bugs';
import { testDb } from './test-db';

const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64').toString('base64');
const jpeg = Buffer.from('another image').toString('base64');
const webp = Buffer.from('a webp image').toString('base64');

async function withUsers() {
  const db = await testDb();
  await db.insert(user).values([
    { id: 'a', name: 'Amit', email: 'a@x.test' },
    { id: 'b', name: '', email: 'b@x.test' },
  ]);
  return db;
}

describe('bug reports', () => {
  it('files a report with several optional screenshots, newest first', async () => {
    const db = await withUsers();
    const first = await createBugReport(db, 'a', { description: '  Totals are off  ', page: '/cash-flow?period=2026-11', images: [] });
    const second = await createBugReport(db, 'b', {
      description: 'Button overlaps',
      page: '/',
      images: [
        { data: png, type: 'image/png' },
        { data: jpeg, type: 'image/jpeg' },
      ],
    });
    const list = await listBugReports(db);
    expect(list.map((b) => [b.id, b.status, b.imageIds.length, b.reporter])).toEqual([
      [second, 'new', 2, 'b@x.test'],
      [first, 'new', 0, 'Amit'],
    ]);
    expect(list[1]!.description).toBe('Totals are off');
    expect(list[0]).not.toHaveProperty('imageData');
    expect(await bugImages(db, second)).toEqual([
      { data: png, type: 'image/png' },
      { data: jpeg, type: 'image/jpeg' },
    ]);
    expect(await bugImage(db, second)).toEqual({ data: png, type: 'image/png' });
    expect(await bugImage(db, second, 1)).toEqual({ data: jpeg, type: 'image/jpeg' });
    expect(await bugImage(db, second, 2)).toBeNull();
    expect(await bugImage(db, first)).toBeNull();
    const [pngId, jpegId] = list[0]!.imageIds;
    expect(await bugImageById(db, second, pngId!)).toEqual({ data: png, type: 'image/png' });
    expect(await bugImageById(db, second, jpegId!)).toEqual({ data: jpeg, type: 'image/jpeg' });
    expect(await bugImageById(db, second, 999)).toBeNull();
  });

  it('refuses an empty description, an odd file type, a huge image or too many images', async () => {
    const db = await withUsers();
    await expect(createBugReport(db, 'a', { description: '   ', page: null, images: [] })).rejects.toThrow('Describe');
    await expect(createBugReport(db, 'a', { description: 'x', page: null, images: [{ data: png, type: 'image/gif' }] })).rejects.toThrow('JPEG');
    await expect(createBugReport(db, 'a', { description: 'x', page: null, images: [{ data: 'A'.repeat(3_000_000), type: 'image/jpeg' }] })).rejects.toThrow('too large');
    await expect(
      createBugReport(db, 'a', { description: 'x', page: null, images: Array.from({ length: 6 }, () => ({ data: png, type: 'image/png' as const })) }),
    ).rejects.toThrow('At most 5');
    const big = Buffer.alloc(800_000, 65).toString('base64');
    await expect(
      createBugReport(db, 'a', { description: 'x', page: null, images: Array.from({ length: 5 }, () => ({ data: big, type: 'image/jpeg' as const })) }),
    ).rejects.toThrow('too large together');
    expect(await listBugReports(db)).toEqual([]);
  });

  it('moves between New, WIP and Fixed, filters by status, and deletes with its images', async () => {
    const db = await withUsers();
    const bug = await createBugReport(db, 'a', { description: 'Crash', page: null, images: [{ data: png, type: 'image/png' }] });
    await createBugReport(db, 'a', { description: 'Other', page: null, images: [] });
    await setBugStatus(db, bug, 'wip');
    expect((await listBugReports(db, 'wip')).map((b) => b.id)).toEqual([bug]);
    await setBugStatus(db, bug, 'fixed');
    expect((await listBugReports(db, 'fixed')).map((b) => b.id)).toEqual([bug]);
    expect(await listBugReports(db, 'wip')).toEqual([]);
    await deleteBugReport(db, bug);
    expect((await listBugReports(db)).map((b) => b.description)).toEqual(['Other']);
    expect(await bugImages(db, bug)).toEqual([]);
    await expect(setBugStatus(db, bug, 'new')).rejects.toThrow('gone');
  });
});

describe('editing a bug report', () => {
  it('lets the reporter keep individual screenshots, replace one and remove another', async () => {
    const db = await withUsers();
    const bug = await createBugReport(db, 'a', {
      description: 'Old',
      page: '/',
      images: [
        { data: png, type: 'image/png' },
        { data: jpeg, type: 'image/jpeg' },
      ],
    });
    await setBugStatus(db, bug, 'wip');
    await updateBugReport(db, bug, 'a', { description: '  New words  ' });
    let [row] = await listBugReports(db);
    expect([row!.description, row!.status, row!.imageIds.length]).toEqual(['New words', 'wip', 2]);
    expect(row!.reporterId).toBe('a');

    const [pngId, jpegId] = row!.imageIds;
    await updateBugReport(db, bug, 'a', { description: 'New words', images: [{ id: pngId! }, { data: webp, type: 'image/webp' }] });
    expect(await bugImages(db, bug)).toEqual([
      { data: png, type: 'image/png' },
      { data: webp, type: 'image/webp' },
    ]);
    expect((await listBugReports(db))[0]!.imageIds).not.toContain(jpegId);

    await updateBugReport(db, bug, 'a', { description: 'New words', images: [{ id: pngId! }] });
    expect(await bugImages(db, bug)).toEqual([{ data: png, type: 'image/png' }]);
    await updateBugReport(db, bug, 'a', { description: 'New words', images: [] });
    [row] = await listBugReports(db);
    expect(row!.imageIds).toEqual([]);
  });

  it('checks every new image before changing anything, and won\'t attach another report\'s image', async () => {
    const db = await withUsers();
    const bug = await createBugReport(db, 'a', { description: 'Mine', page: null, images: [{ data: png, type: 'image/png' }] });
    const other = await createBugReport(db, 'b', { description: 'Theirs', page: null, images: [{ data: jpeg, type: 'image/jpeg' }] });
    const [otherId] = (await listBugReports(db)).find((b) => b.id === other)!.imageIds;

    await expect(
      updateBugReport(db, bug, 'a', { description: 'Changed', images: [{ data: webp, type: 'image/webp' }, { data: png, type: 'image/gif' }] }),
    ).rejects.toThrow('JPEG');
    await expect(updateBugReport(db, bug, 'a', { description: 'Changed', images: [{ id: otherId! }] })).rejects.toThrow('no longer attached');
    await expect(
      updateBugReport(db, bug, 'a', { description: 'Changed', images: Array.from({ length: 6 }, () => ({ data: png, type: 'image/png' as const })) }),
    ).rejects.toThrow('At most 5');
    const row = (await listBugReports(db)).find((b) => b.id === bug)!;
    expect([row.description, row.imageIds.length]).toEqual(['Mine', 1]);
    expect(await bugImages(db, bug)).toEqual([{ data: png, type: 'image/png' }]);
  });

  it('locks a Fixed report: no more edits, only comments', async () => {
    const db = await withUsers();
    const bug = await createBugReport(db, 'a', { description: 'Crash', page: null, images: [] });
    await setBugStatus(db, bug, 'fixed');
    await expect(updateBugReport(db, bug, 'a', { description: 'Changed' })).rejects.toThrow("can't be edited");
    const [row] = await listBugReports(db);
    expect([row!.description, row!.status]).toEqual(['Crash', 'fixed']);
    await addBugComment(db, bug, 'a', 'Fixed by rounding before summing');
    expect((await listBugComments(db, [bug])).get(bug)!.map((c) => c.body)).toEqual(['Fixed by rounding before summing']);
  });

  it('refuses anyone but the reporter, and an empty description', async () => {
    const db = await withUsers();
    const bug = await createBugReport(db, 'a', { description: 'Mine', page: null, images: [] });
    await expect(updateBugReport(db, bug, 'b', { description: 'Not yours' })).rejects.toThrow('Only the person who reported');
    await expect(updateBugReport(db, bug, 'a', { description: ' ' })).rejects.toThrow('Describe');
    await expect(updateBugReport(db, 999, 'a', { description: 'x' })).rejects.toThrow('gone');
    expect((await listBugReports(db))[0]!.description).toBe('Mine');
  });
});

describe('comments', () => {
  it('lists comments per report, oldest first, and only the author can delete one', async () => {
    const db = await withUsers();
    const one = await createBugReport(db, 'a', { description: 'One', page: null, images: [] });
    const two = await createBugReport(db, 'a', { description: 'Two', page: null, images: [] });
    const first = await addBugComment(db, one, 'a', '  Happens on iPhone only  ');
    await addBugComment(db, one, 'b', 'Same here');
    await addBugComment(db, two, 'b', 'Other bug');
    const byBug = await listBugComments(db, [one, two]);
    expect(byBug.get(one)!.map((c) => [c.author, c.body])).toEqual([
      ['Amit', 'Happens on iPhone only'],
      ['b@x.test', 'Same here'],
    ]);
    expect(byBug.get(two)!.map((c) => c.body)).toEqual(['Other bug']);
    expect((await listBugComments(db, [])).size).toBe(0);

    await expect(deleteBugComment(db, first, 'b')).rejects.toThrow('Only the person who wrote');
    await deleteBugComment(db, first, 'a');
    expect((await listBugComments(db, [one])).get(one)!.map((c) => c.body)).toEqual(['Same here']);
  });

  it('refuses an empty comment or a missing report, and goes with its report', async () => {
    const db = await withUsers();
    const bug = await createBugReport(db, 'a', { description: 'One', page: null, images: [] });
    await expect(addBugComment(db, bug, 'a', '   ')).rejects.toThrow('Write a comment');
    await expect(addBugComment(db, 999, 'a', 'Hi')).rejects.toThrow('gone');
    await addBugComment(db, bug, 'a', 'Hi');
    await deleteBugReport(db, bug);
    expect((await listBugComments(db, [bug])).size).toBe(0);
  });
});

describe('the fix command', () => {
  const base = {
    id: 7,
    description: 'The Upcoming tile shows NaN\nafter adding income.',
    page: '/upcoming',
    reporter: 'Amit',
    createdAt: '2026-11-19T15:42:10.000Z',
    origin: 'https://your-tally.vercel.app/',
  };

  it('has the instruction, the details and the description', () => {
    expect(bugFixCommand({ ...base, imageIds: [11] })).toBe(
      [
        'Fix this bug in the Tally repo (thaoninh/tally), verify it, then mark bug #7 as Fixed in Tally (https://your-tally.vercel.app/bugs).',
        '',
        'Bug #7',
        'Reported by: Amit',
        'Reported on: 2026-11-19 15:42 UTC',
        'Page: https://your-tally.vercel.app/upcoming',
        'Screenshot: attached in Tally at https://your-tally.vercel.app/api/bug-reports/7/images/11 (sign in to view)',
        '',
        'Description:',
        'The Upcoming tile shows NaN\nafter adding income.',
      ].join('\n'),
    );
  });

  it('links every screenshot when several were attached', () => {
    expect(bugFixCommand({ ...base, imageIds: [11, 12, 13] })).toContain(
      [
        '3 screenshots attached in Tally (sign in to view):',
        '- https://your-tally.vercel.app/api/bug-reports/7/images/11',
        '- https://your-tally.vercel.app/api/bug-reports/7/images/12',
        '- https://your-tally.vercel.app/api/bug-reports/7/images/13',
      ].join('\n'),
    );
  });

  it('adds the comments so far', () => {
    const text = bugFixCommand({
      ...base,
      imageIds: [],
      comments: [{ author: 'Sam', createdAt: '2026-11-19T16:05:00.000Z', body: 'Only on the 30 days view' }],
    });
    expect(text.endsWith('Description:\nThe Upcoming tile shows NaN\nafter adding income.\n\nComments:\n- Sam (2026-11-19 16:05 UTC): Only on the 30 days view')).toBe(true);
  });

  it('leaves out the screenshot line when there are none', () => {
    const text = bugFixCommand({ ...base, page: null, imageIds: [] });
    expect(text).not.toContain('Screenshot');
    expect(text).toContain('Page: not recorded');
  });
});
