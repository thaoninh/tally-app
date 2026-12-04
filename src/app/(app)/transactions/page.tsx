import { Receipt } from 'lucide-react';
import Link from 'next/link';
import { TransactionFilters } from '@/components/TransactionFilters';
import { ManualEntryButton } from '@/components/ManualEntryForm';
import { TransactionList } from '@/components/TransactionList';
import { buttonClass, Card, Empty, PageHeader } from '@/components/ui';
import { getDb } from '@/db';
import type { Area } from '@/db/schema';
import { categoryFilterOptions, categoryLabel, isCategoryFilterOption, parseCategoryFilter } from '@/lib/categories';
import { todayIso } from '@/lib/format';
import { parseIds } from '@/lib/notice-link';
import { rangeFromParams } from '@/lib/periods';
import { requireUser } from '@/server/auth';
import { myFeatures } from '@/server/features';
import { listAccounts, listCategories, listTransactions, type TransactionFilters as Filters } from '@/server/data';
import { transactionIdsForNotice } from '@/server/inbox';
import { manualEntryAccounts } from '@/server/manual-transactions';

export const metadata = { title: 'Transactions' };

const AREA_VIEWS = new Set(['business', 'rental', 'card_benefit']);

export default async function TransactionsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const user = await requireUser();
  const params = await searchParams;
  const db = await getDb();
  const limit = Math.min(Number(params.limit) || 100, 2000);
  const filters: Filters = { limit: limit + 1 };
  if (params.q) filters.q = params.q;
  if (params.account) filters.accountId = Number(params.account);
  const [accounts, categories, features, entryAccounts] = await Promise.all([listAccounts(db), listCategories(db), myFeatures(), manualEntryAccounts(db)]);
  const categoryOptions = categoryFilterOptions(categories);
  // Ignore an id the Category menu doesn't offer (deleted, or a property heading), so the menu and the list agree.
  const categoryId = parseCategoryFilter(params.category);
  const category =
    categoryId && isCategoryFilterOption(categoryOptions, categoryId) ? categories.find((c) => c.id === categoryId) : undefined;
  if (category) filters.categoryId = category.id;
  const today = todayIso();
  const range = rangeFromParams(params, today);
  if (range?.from) filters.from = range.from;
  if (range?.to) filters.to = range.to;
  if (params.view === 'review') filters.review = true;
  if (params.view === 'recurring') filters.recurring = true;
  if (params.view === 'fixed') filters.fixedCost = true;
  if (params.view === 'income' || params.view === 'expense') filters.kind = params.view;
  if (params.view && AREA_VIEWS.has(params.view)) filters.area = params.view as Area;
  // Opened from a notification: just the transactions it was about (bug #21).
  const linked = params.notice
    ? await transactionIdsForNotice(db, user.id, Number(params.notice) || 0)
    : params.ids !== undefined
      ? parseIds(params.ids)
      : null;
  if (linked) {
    filters.ids = linked;
    filters.limit = Math.max(filters.limit ?? 0, linked.length + 1);
  }
  const rows = await listTransactions(db, filters);
  const more = rows.length > limit;
  const shown = rows.slice(0, limit);
  const moreParams = new URLSearchParams(Object.entries(params).filter((e): e is [string, string] => Boolean(e[1])));
  moreParams.set('limit', String(limit + 200));

  return (
    <>
      <PageHeader
        title="Transactions"
        subtitle={
          category ? (
            <>
              {category.emoji} {categoryLabel(category, new Map(categories.map((c) => [c.id, c])))}
              {' · '}<Link href="/transactions" className="text-accent">Clear</Link>
            </>
          ) : (
            'Tap a transaction to change its category, or Select to change several at once.'
          )
        }
        actions={
          <>
            {/* A one-time income or expense the connected accounts don't show (bug #29). */}
            <ManualEntryButton accounts={entryAccounts} categories={categories} today={today} primary />
            {features.has('receipts') && (
              <Link href="/receipts" className={buttonClass.secondary}>
                <Receipt className="size-4" aria-hidden /> Receipts
              </Link>
            )}
            <Link href="/review" className={buttonClass.secondary}>
              Review queue
            </Link>
          </>
        }
      />
      {linked && (
        <div className="mb-4 rounded-xl border border-accent/40 bg-accent-soft p-3 text-sm" data-testid="notice-banner">
          <p className="font-medium">
            {shown.length === 0
              ? 'The transactions from this notification aren’t listed any more.'
              : `Showing the ${shown.length === 1 ? 'transaction' : `${shown.length} transactions`} from your notification.`}
          </p>
          {linked.length > shown.length && shown.length > 0 && (
            <p className="mt-1 text-muted">
              {linked.length - shown.length} more {linked.length - shown.length === 1 ? 'isn’t' : 'aren’t'} listed: a pending charge gets a new entry once it posts, and hidden accounts aren’t shown.
            </p>
          )}
          <Link href="/transactions" className="mt-2 inline-flex min-h-11 items-center font-medium text-accent">
            Show all transactions
          </Link>
        </div>
      )}
      {!linked && <TransactionFilters
        accounts={accounts.filter((a) => !a.hidden).map((a) => ({ id: a.id, name: a.name }))}
        categoryOptions={categoryOptions}
        categoryId={category?.id}
        today={today}
        range={range}
      />}
      <Card>
        {shown.length === 0 ? (
          <Empty>{params.view === 'review' ? 'Nothing to review. Everything has a category. 🎉' : 'No transactions match.'}</Empty>
        ) : (
          <TransactionList rows={shown} categories={categories} highlight={linked ? new Set(linked) : undefined} selectable />
        )}
        {more && (
          <div className="mt-4 text-center">
            <Link href={`/transactions?${moreParams.toString()}`} scroll={false} className={buttonClass.secondary}>
              Show more
            </Link>
          </div>
        )}
      </Card>
    </>
  );
}
