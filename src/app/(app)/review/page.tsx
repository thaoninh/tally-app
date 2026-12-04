import { ReviewQueue } from '@/components/ReviewQueue';
import { PageHeader } from '@/components/ui';
import { getDb } from '@/db';
import { requireUser } from '@/server/auth';
import { listCategories, listTransactions, reviewCount } from '@/server/data';

export const metadata = { title: 'Review' };

export default async function ReviewPage() {
  await requireUser();
  const db = await getDb();
  const [rows, categories, total] = await Promise.all([
    listTransactions(db, { review: true, limit: 50 }),
    listCategories(db),
    reviewCount(db),
  ]);
  return (
    <div className="mx-auto max-w-xl">
      <PageHeader title="Review" subtitle="Pick a category for each new transaction. Tally remembers your choices." />
      <ReviewQueue rows={rows} categories={categories} total={total} />
    </div>
  );
}
