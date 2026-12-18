import { ReviewQueue } from '@/components/ReviewQueue';
import { PageHeader } from '@/components/ui';
import { getDb } from '@/db';
import { requireUser } from '@/server/auth';
import { todayIso } from '@/lib/format';
import { listCategories, listTransactions, reviewCount } from '@/server/data';
import { reviewSuggestions } from '@/server/review';

export const metadata = { title: 'Review' };

export default async function ReviewPage() {
  await requireUser();
  const db = await getDb();
  const [rows, categories, total] = await Promise.all([
    listTransactions(db, { review: true, limit: 50 }),
    listCategories(db),
    reviewCount(db),
  ]);
  const today = todayIso();
  const suggestions = await reviewSuggestions(db, rows, today);
  return (
    <div className="mx-auto max-w-xl">
      <PageHeader title="Review" subtitle="Pick a category for each new transaction. Choose “All from …” to file the rest from that merchant too." />
      <ReviewQueue rows={rows} categories={categories} total={total} suggestions={suggestions} today={today} />
    </div>
  );
}
