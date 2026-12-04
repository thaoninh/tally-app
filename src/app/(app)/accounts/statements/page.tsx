import Link from 'next/link';
import { AddManualAccount, StatementImport } from '@/components/StatementImport';
import { Card, PageHeader } from '@/components/ui';
import { getDb } from '@/db';
import { requireUser } from '@/server/auth';
import { myFeatures } from '@/server/features';
import { FeatureOff } from '@/components/Features';
import { listStatementImports, statementAccounts } from '@/server/statement-import';
import { shortDate as day } from '@/lib/format';

const shortDate = (iso: string) => `${day(iso)}, ${iso.slice(0, 4)}`;

export const metadata = { title: 'Import a statement' };

export default async function StatementsPage({ searchParams }: { searchParams: Promise<{ account?: string }> }) {
  await requireUser();
  if (!(await myFeatures()).has('statements')) return <FeatureOff feature="statements" />;
  const db = await getDb();
  const [accounts, imports, params] = await Promise.all([statementAccounts(db), listStatementImports(db), searchParams]);
  const nameOf = new Map(accounts.map((a) => [a.id, a.name]));
  const wanted = Number(params.account);
  const initial = accounts.some((a) => a.id === wanted) ? wanted : null;
  return (
    <>
      <PageHeader title="Import a statement" subtitle={<Link href="/accounts" className="text-accent">← Accounts</Link>} />
      <div className="space-y-4">
        <Card>
          <p className="mb-4 text-sm text-muted">
            For cards and accounts Plaid can&apos;t connect, such as American Express or the Amazon Store Card. Choose the
            PDF statement, or a CSV or Quicken (.qfx) download from the card&apos;s website. Tally reads the file once,
            keeps what it found (below) and discards the file. You see what would be added before anything changes, and
            rows already in Tally are skipped.
          </p>
          <StatementImport key={initial ?? 0} accounts={accounts} initialAccountId={initial} />
        </Card>
        <Card title="Where to download">
          <ul className="list-disc space-y-1 pl-5 text-sm text-muted">
            <li>
              <span className="font-medium text-ink">American Express:</span> Statements &amp; Activity → Statements → the PDF, or pick the dates → Download → CSV.
            </li>
            <li>
              <span className="font-medium text-ink">Amazon Store Card (Synchrony):</span> Statements → the PDF, or Activity → Download → CSV or Quicken (.qfx).
            </li>
            <li>
              <span className="font-medium text-ink">Other cards:</span> the PDF statement, or CSV, QFX or OFX under Activity. A PDF must be the bank&apos;s own (with text), not a scan.
            </li>
          </ul>
        </Card>
        {imports.length > 0 && (
          <Card>
            <details>
              <summary className="cursor-pointer py-1 font-semibold">Imported statements ({imports.length})</summary>
              <p className="mt-2 text-xs text-muted">What Tally read from each file, kept as JSON. The files themselves aren&apos;t stored.</p>
              <ul className="mt-2 divide-y divide-line text-sm">
                {imports.map((i) => (
                  <li key={i.id} className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 py-2">
                    <span className="min-w-0">
                      <span className="block truncate font-medium">{i.fileName}</span>
                      <span className="block text-xs text-muted">
                        {nameOf.get(i.accountId) ?? 'Account'} · {i.format.toUpperCase()}
                        {i.periodFrom && i.periodTo ? ` · ${shortDate(i.periodFrom)} – ${shortDate(i.periodTo)}` : ''} · {i.added} added
                      </span>
                    </span>
                    <a href={`/api/statement-imports/${i.id}`} target="_blank" rel="noreferrer" className="inline-flex min-h-11 items-center text-xs font-medium text-accent">
                      View JSON
                    </a>
                  </li>
                ))}
              </ul>
            </details>
          </Card>
        )}
        <Card title="Add a card Plaid can't connect">
          <AddManualAccount />
        </Card>
      </div>
    </>
  );
}
