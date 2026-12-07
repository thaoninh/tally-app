import Link from 'next/link';
import { notFound } from 'next/navigation';
import { appName } from '@/lib/app-name';
import { isSelfHosted } from '@/server/setup-key';
import { BugComments, BugStatusControl, CopyFixCommand, DeleteBugButton, EditBugButton, ReportBugButton } from '@/components/BugReports';
import { BugRow } from '@/components/BugSummary';
import { Card, Empty, PageHeader } from '@/components/ui';
import { getDb } from '@/db';
import { BUG_STATUSES, type BugStatus } from '@/db/schema';
import { BUG_STATUS_LABELS } from '@/lib/bugs';
import { requireUser } from '@/server/auth';
import { myFeatures } from '@/server/features';
import { FeatureOff } from '@/components/Features';
import { listBugComments, listBugReports } from '@/server/bugs';

export const metadata = { title: 'Bug reports' };

const commentCount = (n: number) => (n > 0 ? ` · ${n} comment${n === 1 ? '' : 's'}` : null);

const when = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'short' });

export default async function BugsPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const me = await requireUser();
  // A copy made with the installer has no bug reporting at all, so there is nothing to turn on.
  if (isSelfHosted()) notFound();
  if (!(await myFeatures()).has('bugReports')) return <FeatureOff feature="bugReports" />;
  const params = await searchParams;
  const status = (BUG_STATUSES as readonly string[]).includes(params.status ?? '') ? (params.status as BugStatus) : undefined;
  const db = await getDb();
  const [bugs, all] = await Promise.all([listBugReports(db, status), status ? listBugReports(db) : null]);
  const everything = all ?? bugs;
  const selfHosted = isSelfHosted();
  const comments = await listBugComments(db, bugs.map((b) => b.id));
  const counts = Object.fromEntries(BUG_STATUSES.map((s) => [s, everything.filter((b) => b.status === s).length])) as Record<BugStatus, number>;
  const filters: { key?: BugStatus; label: string; n: number }[] = [
    { label: 'All', n: everything.length },
    ...BUG_STATUSES.map((s) => ({ key: s, label: BUG_STATUS_LABELS[s], n: counts[s] })),
  ];

  return (
    <>
      <PageHeader
        title="Bug reports"
        subtitle={selfHosted ? `What's broken in ${appName()}. Mark each one as you go.` : "What's broken in Tally. Copy a fix command into a coding agent, then mark it Fixed."}
        actions={
          <div className="w-44">
            <ReportBugButton />
          </div>
        }
      />
      <nav aria-label="Filter by status" className="mb-4 flex flex-wrap gap-2">
        {filters.map((f) => (
          <Link
            key={f.label}
            href={f.key ? `/bugs?status=${f.key}` : '/bugs'}
            aria-current={status === f.key ? 'page' : undefined}
            className="rounded-full border border-line px-3 py-1.5 text-sm font-medium text-muted hover:text-ink aria-[current=page]:border-accent aria-[current=page]:bg-accent-soft aria-[current=page]:text-accent"
          >
            {f.label} <span className="num">{f.n}</span>
          </Link>
        ))}
      </nav>
      {bugs.length === 0 ? (
        <Card>
          <Empty>{status ? `No ${BUG_STATUS_LABELS[status]} bug reports.` : 'No bug reports yet.'}</Empty>
        </Card>
      ) : (
        <ul className="space-y-3">
          {bugs.map((b) => (
            <li key={b.id}>
              <BugRow
                id={b.id}
                status={b.status}
                description={b.description}
                meta={
                  <>
                    {b.reporter} · <time dateTime={b.createdAt.toISOString()}>{when.format(b.createdAt)}</time>
                    {commentCount(comments.get(b.id)?.length ?? 0)}
                  </>
                }
              >
                <div>
                  <div className="min-w-0">
                    {b.page && (
                      <div className="mb-1 text-xs text-muted">
                        <Link href={b.page} className="truncate font-mono text-accent">
                          {b.page}
                        </Link>
                      </div>
                    )}
                    <p className="whitespace-pre-wrap break-words text-sm">{b.description}</p>
                  </div>
                  {/* Up to five thumbnails wrap below the text, so they never push it off a phone screen. */}
                  {b.imageIds.length > 0 && (
                    <div className="mt-3 flex flex-wrap gap-2">
                      {b.imageIds.map((imageId, index) => (
                        <a key={imageId} href={`/api/bug-reports/${b.id}/images/${imageId}`} target="_blank" rel="noreferrer">
                          <img
                            src={`/api/bug-reports/${b.id}/images/${imageId}`}
                            alt={`Screenshot ${index + 1} for bug #${b.id}`}
                            loading="lazy"
                            className="size-20 rounded-xl border border-line object-cover sm:size-28"
                          />
                        </a>
                      ))}
                    </div>
                  )}
                </div>
                <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-line pt-3">
                  <BugStatusControl key={b.status} id={b.id} status={b.status} />
                  {/* The fix command points at Sam's repo, so installer copies (bug #34) don't show it. */}
                  {b.status !== 'fixed' && !selfHosted && (
                    <CopyFixCommand
                      bug={{
                        id: b.id,
                        description: b.description,
                        page: b.page,
                        reporter: b.reporter,
                        createdAt: b.createdAt.toISOString(),
                        imageIds: b.imageIds,
                        comments: (comments.get(b.id) ?? []).map((c) => ({ author: c.author, createdAt: c.createdAt.toISOString(), body: c.body })),
                      }}
                    />
                  )}
                  <span className="ml-auto flex items-center gap-1">
                    {b.reporterId === me.id && b.status !== 'fixed' && <EditBugButton bug={{ id: b.id, description: b.description, imageIds: b.imageIds, status: b.status }} />}
                    <DeleteBugButton id={b.id} />
                  </span>
                </div>
                <BugComments
                  bugId={b.id}
                  fixed={b.status === 'fixed'}
                  comments={(comments.get(b.id) ?? []).map((c) => ({
                    id: c.id,
                    author: c.author,
                    mine: c.authorId === me.id,
                    body: c.body,
                    createdAt: c.createdAt.toISOString(),
                    when: when.format(c.createdAt),
                  }))}
                />
              </BugRow>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
