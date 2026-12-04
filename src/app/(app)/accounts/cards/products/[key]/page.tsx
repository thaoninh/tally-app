import { ArrowLeft } from 'lucide-react';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { CardLookup } from '@/components/CardLookup';
import { CardProductEditor } from '@/components/CardProductEditor';
import { FeatureOff } from '@/components/Features';
import { Card, PageHeader } from '@/components/ui';
import { getDb } from '@/db';
import { shortDate } from '@/lib/format';
import { geminiConfigured } from '@/server/ai';
import { requireUser } from '@/server/auth';
import { cardProductData, listCardProducts, lookupState, lookupTopic } from '@/server/card-products';
import { myFeatures } from '@/server/features';
import { cardRequestUrl } from '@/lib/shared-cards';
import { cardDataRepo } from '@/server/shared-cards';

export const metadata = { title: 'Card benefits' };

const SOURCE_TEXT = {
  bundled: 'From the list Tally comes with',
  shared: 'From the shared card list',
  edited: 'Edited here',
  lookup: 'Looked up with Gemini',
  recheck: 'Re-checked with Gemini',
} as const;

/** One card's benefits: check them with Gemini, or edit any value by hand. */
export default async function CardProductPage({ params }: { params: Promise<{ key: string }> }) {
  await requireUser();
  if (!(await myFeatures()).has('cardReview')) return <FeatureOff feature="cardReview" />;
  const key = decodeURIComponent((await params).key);
  const db = await getDb();
  const [data, { info }] = await Promise.all([cardProductData(db, key), listCardProducts(db)]);
  const meta = info.get(key);
  if (!data || !meta) notFound();
  const topic = lookupTopic({ key });
  const repo = cardDataRepo();
  return (
    <div className="space-y-4">
      <Link href="/accounts/cards" className="inline-flex min-h-11 items-center gap-1 text-sm text-muted hover:text-ink">
        <ArrowLeft className="size-4" aria-hidden /> Fees vs. benefits
      </Link>
      <PageHeader title={data.name} subtitle={`${SOURCE_TEXT[meta.source]} · checked ${shortDate(data.checkedOn)}, ${data.checkedOn.slice(0, 4)}`} />
      {meta.shared ? (
        <Card title="Kept current by the shared list">
          <p className="text-sm text-muted">
            This card is on the shared card list, which is checked against the issuer every month and downloaded by Tally every day.
            {meta.source === 'edited' && ' You edited it here, so Tally keeps your version until you go back to the shared one.'}
          </p>
          {repo && (
            <p className="mt-2 text-sm">
              Spot something wrong or missing?{' '}
              <a href={cardRequestUrl(repo, data.name, 'fix')} target="_blank" rel="noreferrer" className="text-accent underline" data-testid="card-report">
                Tell the shared list
              </a>
              , or fix it below for this Tally.
            </p>
          )}
        </Card>
      ) : (
        <Card title="Keep it current">
          <p className="mb-3 text-sm text-muted">
            Gemini searches the card’s pages and recent reviews and shows you what changed before anything is saved. Tally also does this by itself once a month for each card you use.
          </p>
          <CardLookup cardKey={key} topic={topic} initial={await lookupState(db, topic)} geminiReady={geminiConfigured()} />
        </Card>
      )}
      <Card title="Edit by hand">
        <CardProductEditor
          initial={data}
          canReset={(meta.bundled || meta.shared) && ['edited', 'lookup', 'recheck'].includes(meta.source)}
          resetLabel={meta.shared ? 'Go back to the shared list' : 'Go back to Tally’s list'}
        />
      </Card>
    </div>
  );
}
