import { ChevronLeft } from 'lucide-react';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { DeleteExpectedButton, PaidButton, ResumeButton, StopButton } from '@/components/UpcomingList';
import { amountText, CADENCE } from '@/lib/upcoming';
import { Card, Money } from '@/components/ui';
import { getDb } from '@/db';
import { longDate, money, shortDate } from '@/lib/format';
import { requireUser } from '@/server/auth';
import { predictionDetail } from '@/server/predictions';

export const metadata = { title: 'Upcoming' };

/** How many recent times set the expected amount (the middle of them). */
const RECENT = 3;

export default async function PredictionPage({ params }: { params: Promise<{ key: string }> }) {
  await requireUser();
  const key = decodeURIComponent((await params).key);
  const detail = await predictionDetail(await getDb(), key);
  if (!detail) notFound();
  const { label, next, stopped, history, origin } = detail;
  const first = next[0];
  const amountCents = first?.amountCents ?? stopped?.amountCents ?? history[0]?.amountCents ?? 0;
  const days = new Set(history.map((h) => h.date));
  const recentDays = [...days].slice(0, RECENT);
  const total = history.reduce((s, h) => s + h.amountCents, 0);

  return (
    <div className="mx-auto max-w-2xl space-y-4">
      <Link href="/upcoming" className="-ml-1 inline-flex items-center gap-1 text-sm text-muted hover:text-ink">
        <ChevronLeft className="size-4" aria-hidden /> Upcoming
      </Link>

      <section className="card p-5 text-center">
        <h1 className="break-words text-lg font-semibold">{label}</h1>
        <p className={`num mt-2 text-4xl font-bold tracking-tight ${amountCents > 0 ? 'text-pos' : 'text-neg'}`}>
          {amountText({ amountCents, approximate: first?.approximate })}
        </p>
        <p className="mt-2 text-sm text-muted">
          {stopped
            ? `Will no longer happen · stopped ${longDate(stopped.stoppedOn)}`
            : first
              ? `Next ${longDate(first.date)} · ${first.source === 'mortgage' ? 'every month' : first.cadence === 'once' ? 'once' : CADENCE[first.cadence].toLowerCase()}`
              : 'Not expected in the next few months'}
        </p>
        {first?.approximate && (
          <p className="mt-1 text-xs text-muted">The amount changes, so this is the middle of the last {Math.min(RECENT, recentDays.length)}.</p>
        )}
        <div className="mt-3 flex justify-center">
          {detail.source === 'expected' ? (
            first && (
              <span className="inline-flex items-center gap-1 text-sm text-muted">
                Paid <PaidButton p={first} /> · Delete <DeleteExpectedButton p={first} />
              </span>
            )
          ) : stopped ? (
            <span className="inline-flex items-center gap-1 text-sm text-muted">
              Expect it again <ResumeButton row={{ key, label }} />
            </span>
          ) : (
            <span className="inline-flex items-center gap-1 text-sm text-muted">
              Will no longer happen <StopButton p={{ key, label, amountCents }} />
            </span>
          )}
        </div>
      </section>

      {next.length > 1 && (
        <Card title="Coming up">
          <ul className="divide-y divide-line text-sm">
            {next.map((p) => (
              <li key={p.date} className="flex justify-between gap-3 py-2">
                <span>{longDate(p.date)}</span>
                <span className="num">{amountText(p)}</span>
              </li>
            ))}
          </ul>
        </Card>
      )}

      {origin && (
        <Card title={origin.title}>
          <ul className="space-y-1 text-sm">
            {origin.lines.map((l) => (
              <li key={l}>{l}</li>
            ))}
          </ul>
          <Link href={origin.href} className="mt-2 inline-block text-sm font-medium text-accent">
            Change it
          </Link>
        </Card>
      )}

      {detail.source === 'history' && (
        <Card
          title="Based on these transactions"
          action={history.length > 0 && <span className="text-sm text-muted">{history.length} in the last 13 months</span>}
        >
          {history.length === 0 ? (
            <p className="text-sm text-muted">No transactions from this merchant in the last 13 months.</p>
          ) : (
            <>
              <p className="mb-2 text-xs text-muted">
                The highlighted {Math.min(RECENT, recentDays.length) === 1 ? 'one sets' : `${Math.min(RECENT, recentDays.length)} set`} the expected
                amount; the dates set the schedule. Total {money(Math.abs(total))}.
              </p>
              <ul className="divide-y divide-line overflow-hidden rounded-xl border border-line">
                {history.map((h) => (
                  <li key={h.id} className={`flex items-start gap-3 p-3 ${recentDays.includes(h.date) ? 'bg-accent-soft' : ''}`}>
                    <span className="w-14 shrink-0 text-xs text-muted">{shortDate(h.date)}</span>
                    <span className="min-w-0 flex-1">
                      <span className="block break-words text-sm">{h.merchant ?? h.name}</span>
                      <span className="block break-words text-xs text-muted">
                        {h.accountName}
                        {h.merchant && h.merchant !== h.name ? ` · ${h.name}` : ''}
                        {h.pending ? ' · pending' : ''}
                      </span>
                    </span>
                    <Money cents={h.amountCents} signed colored className="shrink-0 text-sm" />
                  </li>
                ))}
              </ul>
            </>
          )}
        </Card>
      )}
    </div>
  );
}
