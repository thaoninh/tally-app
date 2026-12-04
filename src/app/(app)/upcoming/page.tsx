import Link from 'next/link';
import { StoppedList, UpcomingList } from '@/components/UpcomingList';
import { Card, Money, PageHeader } from '@/components/ui';
import { getDb } from '@/db';
import { requireUser } from '@/server/auth';
import { listStoppedPredictions, upcomingPredictions } from '@/server/predictions';

export const metadata = { title: 'Upcoming' };

const RANGES = [7, 14, 30] as const;

export default async function UpcomingPage({ searchParams }: { searchParams: Promise<{ days?: string }> }) {
  await requireUser();
  const asked = Number((await searchParams).days);
  const days = RANGES.find((r) => r === asked) ?? 7;
  const db = await getDb();
  const [predictions, stopped] = await Promise.all([upcomingPredictions(db, days), listStoppedPredictions(db)]);
  const out = predictions.filter((p) => p.amountCents < 0).reduce((s, p) => s + p.amountCents, 0);
  const inn = predictions.filter((p) => p.amountCents > 0).reduce((s, p) => s + p.amountCents, 0);
  return (
    <div className="mx-auto max-w-2xl space-y-4">
      <PageHeader
        title="Upcoming"
        subtitle="Transactions Tally expects, from the patterns in your history and your mortgage schedules."
        actions={
          <div className="flex rounded-xl border border-line p-0.5 text-sm">
            {RANGES.map((r) => (
              <Link
                key={r}
                href={`/upcoming?days=${r}`}
                aria-current={r === days ? 'page' : undefined}
                className="rounded-lg px-3 py-1.5 text-muted aria-[current=page]:bg-accent-soft aria-[current=page]:font-semibold aria-[current=page]:text-accent"
              >
                {r === 7 ? 'This week' : `${r} days`}
              </Link>
            ))}
          </div>
        }
      />
      <Card
        title={`${predictions.length} expected`}
        action={
          <span className="text-sm text-muted">
            <span className="whitespace-nowrap text-neg">
              <Money cents={Math.abs(out)} /> out
            </span>
            {inn > 0 && (
              <>
                {' · '}
                <span className="whitespace-nowrap text-pos">
                  <Money cents={inn} signed /> in
                </span>
              </>
            )}
          </span>
        }
      >
        <UpcomingList predictions={predictions} />
      </Card>
      <Card title="Will no longer happen">
        <p className="mb-2 text-sm text-muted">
          Left out of Upcoming and the Sunday notification. Tap the plus to expect one again; if one charges you again, Tally expects it again on its own.
        </p>
        <StoppedList rows={stopped} />
      </Card>
    </div>
  );
}
