import { ArrowLeft, ExternalLink } from 'lucide-react';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { CardUpdateDecision } from '@/components/CardLookup';
import { FeatureOff } from '@/components/Features';
import { Card, PageHeader } from '@/components/ui';
import { getDb } from '@/db';
import { shortDate } from '@/lib/format';
import { requireUser } from '@/server/auth';
import { cardUpdate } from '@/server/card-products';
import { myFeatures } from '@/server/features';

export const metadata = { title: 'Card benefit update' };

const STATUS_TEXT = { applied: 'Applied', dismissed: 'Dismissed', pending: null } as const;

/** What Gemini found for a card, side by side with what Tally has, to apply or dismiss. */
export default async function CardUpdatePage({ params }: { params: Promise<{ id: string }> }) {
  await requireUser();
  if (!(await myFeatures()).has('cardReview')) return <FeatureOff feature="cardReview" />;
  const id = Number((await params).id);
  if (!Number.isInteger(id)) notFound();
  const update = await cardUpdate(await getDb(), id);
  if (!update) notFound();
  const isNew = update.current === null;
  const done = STATUS_TEXT[update.status];
  return (
    <div className="space-y-4">
      <Link href="/accounts/cards" className="inline-flex min-h-11 items-center gap-1 text-sm text-muted hover:text-ink">
        <ArrowLeft className="size-4" aria-hidden /> Fees vs. benefits
      </Link>
      <PageHeader
        title={isNew ? `New card: ${update.data.name}` : `${update.data.name}: ${update.changes.length} change${update.changes.length === 1 ? '' : 's'}`}
        subtitle={`Found by Gemini on ${shortDate(update.createdAt.toISOString().slice(0, 10))}. Check it against the sources before applying: nothing changes in Tally until you do.`}
      />
      {done && <p className="rounded-xl bg-surface-2 p-3 text-sm">{done}.</p>}
      {!update.searched && (
        <p className="rounded-xl bg-warn-soft p-3 text-sm" data-testid="update-unsearched">
          <span className="font-semibold">Not checked on the web.</span> Gemini couldn’t search with this key, so this is only what it already knew, which may be out of date. Check each number on the card’s official page before adding it, or fix it afterwards under “Edit by hand”.
        </p>
      )}

      <Card title={isNew ? 'What it found' : 'What changed'}>
        {isNew ? (
          <ul className="divide-y divide-line text-sm" data-testid="update-benefits">
            <li className="flex justify-between gap-3 py-2">
              <span>Annual fee</span>
              <span className="font-semibold">${update.data.annualFeeCents / 100}</span>
            </li>
            {update.data.benefits.map((b) => (
              <li key={b.key} className="py-2">
                <div className="flex justify-between gap-3">
                  <span className="min-w-0 break-words font-medium">{b.name}</span>
                  <span className="shrink-0">${b.yearlyCents / 100} a year</span>
                </div>
                <p className="text-xs text-muted">
                  {b.resets}
                  {b.until && ` · until ${b.until}`}
                  {b.activate && ' · turn it on first'}
                </p>
              </li>
            ))}
            {update.data.earn.map((e) => (
              <li key={e.label} className="flex justify-between gap-3 py-2 text-xs">
                <span className="min-w-0 break-words">{e.label}</span>
                <span className="shrink-0">{e.rate}×</span>
              </li>
            ))}
          </ul>
        ) : update.changes.length === 0 ? (
          <p className="text-sm text-muted">Nothing differs from what Tally has now.</p>
        ) : (
          <ul className="divide-y divide-line text-sm" data-testid="update-changes">
            {update.changes.map((c, i) => (
              <li key={i} className="py-2">
                <p className="font-medium">{c.label}</p>
                <p className="mt-0.5 text-xs">
                  {c.before !== null && <span className="text-neg line-through">{c.before}</span>}
                  {c.before !== null && c.after !== null && ' → '}
                  {c.after !== null && <span className="text-pos">{c.after}</span>}
                </p>
              </li>
            ))}
          </ul>
        )}
      </Card>

      {update.notes.length > 0 && (
        <Card title="Couldn’t confirm">
          <ul className="list-disc space-y-1 pl-5 text-sm">
            {update.notes.map((n) => (
              <li key={n}>{n}</li>
            ))}
          </ul>
        </Card>
      )}

      <Card title="Sources">
        {update.sources.length + update.data.sources.length === 0 ? (
          <p className="text-sm text-muted">Gemini didn’t say where it found this. Check the card’s own page before applying.</p>
        ) : (
          <ul className="space-y-1 text-sm">
            {[...update.data.sources.map((url) => ({ url, title: new URL(url).hostname })), ...update.sources].map((s) => (
              <li key={s.url}>
                <a href={s.url} target="_blank" rel="noreferrer" className="inline-flex min-h-11 items-center gap-1 text-accent underline">
                  {s.title} <ExternalLink className="size-3.5" aria-hidden />
                </a>
              </li>
            ))}
          </ul>
        )}
      </Card>

      {update.status === 'pending' && <CardUpdateDecision id={update.id} isNew={isNew} />}
    </div>
  );
}
