import Link from 'next/link';
import { ReportImport } from '@/components/ReportImport';
import { Card, PageHeader } from '@/components/ui';
import { getDb } from '@/db';
import { requireUser } from '@/server/auth';
import { listAccounts } from '@/server/data';
import { reportCounts } from '@/server/report-import';
import { shortDate as day } from '@/lib/format';

const shortDate = (iso: string) => `${day(iso)}, ${iso.slice(0, 4)}`;

export const metadata = { title: 'Fill gaps from a report' };

export default async function ReportGapsPage() {
  await requireUser();
  const db = await getDb();
  const [accounts, counts] = await Promise.all([listAccounts(db), reportCounts(db)]);
  const total = counts.reduce((s, c) => s + c.n, 0);
  return (
    <>
      <PageHeader
        title="Fill gaps from a report"
        subtitle={<Link href="/settings" className="text-accent">← Settings</Link>}
      />
      <div className="space-y-4">
        <Card>
          <p className="mb-4 text-sm text-muted">
            Not a bank import: this only adds what Tally is missing from another app&apos;s transaction export, such as
            cards Plaid can&apos;t connect (American Express) or dates older than a bank&apos;s history. A row counts as
            already in Tally when the same account has the same amount within two days. You see exactly what would be
            added before anything changes.
          </p>
          <ReportImport
            accounts={accounts.filter((a) => a.type !== 'real_estate').map((a) => ({ id: a.id, name: a.name, mask: a.mask, connected: a.plaidItemId !== null }))}
            alreadyFromReport={total}
          />
        </Card>
        {counts.length > 0 && (
          <Card title="Already filled in">
            <ul className="divide-y divide-line text-sm">
              {counts.map((c) => (
                <li key={c.accountId} className="flex justify-between gap-3 py-2">
                  <span>{c.name}</span>
                  <span className="text-muted">
                    {c.n} · {shortDate(c.from)} – {shortDate(c.to)}
                  </span>
                </li>
              ))}
            </ul>
          </Card>
        )}
      </div>
    </>
  );
}
