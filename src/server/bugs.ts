import { and, asc, desc, eq, inArray } from 'drizzle-orm';
import type { Db } from '@/db';
import { bugComments, bugReportImages, bugReports, user, type BugStatus } from '@/db/schema';
import { BUG_IMAGE_TYPES, MAX_BUG_IMAGES, MAX_BUG_IMAGE_BYTES, MAX_BUG_IMAGE_TOTAL_CHARS } from '@/lib/bugs';

export type BugImage = { data: string; type: string };
/** An already saved image is referred to by id; a new one carries its data. */
export type BugImageRef = BugImage | { id: number };

export type BugInput = { description: string; page: string | null; images: BugImage[] };

/** `images` left out keeps them all; [] removes them; saved ones are {id}, new ones {data, type}. */
export type BugEdit = { description: string; images?: BugImageRef[] };

export type BugReportRow = {
  id: number;
  reporterId: string;
  description: string;
  page: string | null;
  status: BugStatus;
  imageIds: number[];
  reporter: string;
  createdAt: Date;
  updatedAt: Date;
};

/** Decoded size of a base64 string. */
const base64Bytes = (data: string) => Math.floor((data.length * 3) / 4) - (data.endsWith('==') ? 2 : data.endsWith('=') ? 1 : 0);

function cleanDescription(text: string) {
  const description = text.trim();
  if (!description) throw new Error('Describe what went wrong');
  return description;
}

function checkImage(image: BugImage) {
  if (!(BUG_IMAGE_TYPES as readonly string[]).includes(image.type)) throw new Error('The screenshot must be a JPEG, PNG or WebP image');
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(image.data)) throw new Error('The screenshot could not be read');
  if (base64Bytes(image.data) > MAX_BUG_IMAGE_BYTES) throw new Error('The screenshot is too large (2 MB at most)');
}

const isNewImage = (image: BugImageRef): image is BugImage => 'data' in image;

function checkImages(images: BugImageRef[]) {
  if (images.length > MAX_BUG_IMAGES) throw new Error(`At most ${MAX_BUG_IMAGES} screenshots can be attached`);
  let total = 0;
  for (const image of images) {
    if (!isNewImage(image)) continue;
    checkImage(image);
    total += image.data.length;
  }
  if (total > MAX_BUG_IMAGE_TOTAL_CHARS) throw new Error('The screenshots are too large together');
}

export async function createBugReport(db: Db, reporterId: string, input: BugInput) {
  const description = cleanDescription(input.description);
  checkImages(input.images);
  return db.transaction(async (tx) => {
    const [row] = await tx.insert(bugReports).values({ reporterId, description, page: input.page }).returning({ id: bugReports.id });
    const bugId = row!.id;
    if (input.images.length) {
      await tx.insert(bugReportImages).values(input.images.map((image) => ({ bugId, data: image.data, type: image.type })));
    }
    return bugId;
  });
}

/** Newest first, without the image data. */
export async function listBugReports(db: Db, status?: BugStatus): Promise<BugReportRow[]> {
  const rows = await db
    .select({
      id: bugReports.id,
      reporterId: bugReports.reporterId,
      description: bugReports.description,
      page: bugReports.page,
      status: bugReports.status,
      reporterName: user.name,
      reporterEmail: user.email,
      createdAt: bugReports.createdAt,
      updatedAt: bugReports.updatedAt,
    })
    .from(bugReports)
    .innerJoin(user, eq(user.id, bugReports.reporterId))
    .where(status ? eq(bugReports.status, status) : undefined)
    .orderBy(desc(bugReports.createdAt), desc(bugReports.id));
  const ids = rows.map((r) => r.id);
  const images = ids.length
    ? await db
        .select({ id: bugReportImages.id, bugId: bugReportImages.bugId })
        .from(bugReportImages)
        .where(inArray(bugReportImages.bugId, ids))
        .orderBy(asc(bugReportImages.id))
    : [];
  const byBug = new Map<number, number[]>();
  for (const image of images) byBug.set(image.bugId, [...(byBug.get(image.bugId) ?? []), image.id]);
  return rows.map(({ reporterName, reporterEmail, ...r }) => ({
    ...r,
    imageIds: byBug.get(r.id) ?? [],
    reporter: reporterName || reporterEmail,
  }));
}

/** Only the person who reported it can edit it, and only until it's Fixed; after that, add a comment. */
export async function updateBugReport(db: Db, id: number, userId: string, edit: BugEdit) {
  const [row] = await db.select({ reporterId: bugReports.reporterId, status: bugReports.status }).from(bugReports).where(eq(bugReports.id, id));
  if (!row) throw new Error('That bug report is gone');
  if (row.reporterId !== userId) throw new Error('Only the person who reported this bug can edit it');
  if (row.status === 'fixed') throw new Error("A fixed bug can't be edited. Add a comment instead.");
  const description = cleanDescription(edit.description);
  if (edit.images) checkImages(edit.images);
  await db.transaction(async (tx) => {
    await tx.update(bugReports).set({ description, updatedAt: new Date() }).where(eq(bugReports.id, id));
    if (!edit.images) return;
    const existing = await tx
      .select({ id: bugReportImages.id })
      .from(bugReportImages)
      .where(eq(bugReportImages.bugId, id))
      .orderBy(asc(bugReportImages.id));
    const keep = new Set(
      edit.images.filter((image): image is { id: number } => !isNewImage(image)).map((image) => image.id),
    );
    for (const savedId of keep) {
      if (!existing.some((image) => image.id === savedId)) throw new Error('A screenshot is no longer attached to this report');
    }
    const removed = existing.filter((image) => !keep.has(image.id)).map((image) => image.id);
    if (removed.length) await tx.delete(bugReportImages).where(inArray(bugReportImages.id, removed));
    const added = edit.images.filter(isNewImage);
    if (added.length) await tx.insert(bugReportImages).values(added.map((image) => ({ bugId: id, data: image.data, type: image.type })));
  });
}

export async function setBugStatus(db: Db, id: number, status: BugStatus) {
  const updated = await db.update(bugReports).set({ status, updatedAt: new Date() }).where(eq(bugReports.id, id)).returning({ id: bugReports.id });
  if (!updated.length) throw new Error('That bug report is gone');
}

export async function deleteBugReport(db: Db, id: number) {
  await db.delete(bugReports).where(eq(bugReports.id, id));
}

/** All screenshots on a report, in the order they were added. */
export async function bugImages(db: Db, id: number): Promise<BugImage[]> {
  return db
    .select({ data: bugReportImages.data, type: bugReportImages.type })
    .from(bugReportImages)
    .where(eq(bugReportImages.bugId, id))
    .orderBy(asc(bugReportImages.id));
}

export async function bugImage(db: Db, id: number, index = 0): Promise<BugImage | null> {
  if (!Number.isInteger(index) || index < 0) return null;
  const [image] = await db
    .select({ data: bugReportImages.data, type: bugReportImages.type })
    .from(bugReportImages)
    .where(eq(bugReportImages.bugId, id))
    .orderBy(asc(bugReportImages.id))
    .limit(1)
    .offset(index);
  return image ?? null;
}

/** A screenshot by its own id; the bug id must match, so old links can't read another report's image. */
export async function bugImageById(db: Db, id: number, imageId: number): Promise<BugImage | null> {
  const [image] = await db
    .select({ data: bugReportImages.data, type: bugReportImages.type })
    .from(bugReportImages)
    .where(and(eq(bugReportImages.id, imageId), eq(bugReportImages.bugId, id)))
    .limit(1);
  return image ?? null;
}

export type BugCommentRow = { id: number; bugId: number; authorId: string; author: string; body: string; createdAt: Date };

/** Anyone signed in can comment on any report, whatever its status. */
export async function addBugComment(db: Db, bugId: number, authorId: string, text: string) {
  const body = text.trim();
  if (!body) throw new Error('Write a comment first');
  const [bug] = await db.select({ id: bugReports.id }).from(bugReports).where(eq(bugReports.id, bugId));
  if (!bug) throw new Error('That bug report is gone');
  const [row] = await db.insert(bugComments).values({ bugId, authorId, body }).returning({ id: bugComments.id });
  return row!.id;
}

/** Oldest first, grouped by report. */
export async function listBugComments(db: Db, bugIds: number[]): Promise<Map<number, BugCommentRow[]>> {
  const byBug = new Map<number, BugCommentRow[]>();
  if (!bugIds.length) return byBug;
  const rows = await db
    .select({
      id: bugComments.id,
      bugId: bugComments.bugId,
      authorId: bugComments.authorId,
      name: user.name,
      email: user.email,
      body: bugComments.body,
      createdAt: bugComments.createdAt,
    })
    .from(bugComments)
    .innerJoin(user, eq(user.id, bugComments.authorId))
    .where(inArray(bugComments.bugId, bugIds))
    .orderBy(asc(bugComments.createdAt), asc(bugComments.id));
  for (const { name, email, ...r } of rows) {
    const list = byBug.get(r.bugId) ?? [];
    list.push({ ...r, author: name || email });
    byBug.set(r.bugId, list);
  }
  return byBug;
}

/** Only the person who wrote a comment can delete it. */
export async function deleteBugComment(db: Db, commentId: number, userId: string) {
  const [row] = await db.select({ authorId: bugComments.authorId }).from(bugComments).where(eq(bugComments.id, commentId));
  if (!row) return;
  if (row.authorId !== userId) throw new Error('Only the person who wrote this comment can delete it');
  await db.delete(bugComments).where(eq(bugComments.id, commentId));
}
