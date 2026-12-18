import { Receipt } from 'lucide-react';
import Link from 'next/link';
import { TransactionFilters } from '@/components/TransactionFilters';
import { ManualEntryButton } from '@/components/ManualEntryForm';
import { TransactionList } from '@/components/TransactionList';
import { buttonClass, Card, Empty, PageHeader } from '@/components/ui';
import { getDb } from '@/db';
import type { Area } from '@/db/schema';
import { categoryFilterOptions, categoryLabel, isCategoryFilterOption, parseCategoryFilter } from '@/lib/categories';
import { amountTone, signedMoney, todayIso } from '@/lib/format';
import { parseIds } from '@/lib/notice-link';
import { rangeFromParams } from '@/lib/periods';
import { moneyView, NOT_IN_MONEY_IN, parseSort, sortsByDate, viewTotal } from '@/lib/transaction-views';
import { requireUser } from '@/server/auth';
import { myFeatures } from '@/server/features';
import { listAccounts, listCategories, listTransactions, type TransactionFilters as Filters } from '@/server/data';
import { likelyDuplicateIds } from '@/server/duplicates';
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
  const money = moneyView(params.view);
  if (money) Object.assign(filters, money);
  const sort = parseSort(params.sort);
  if (sort !== 'newest') filters.sort = sort;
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
  // Transactions → Possible duplicates (QA 2026-12-17 #18): both copies of each likely pair.
  const duplicates = !linked && params.view === 'duplicates' ? await likelyDuplicateIds(db, today) : null;
  if (duplicates) {
    filters.ids = duplicates;
    filters.limit = Math.max(filters.limit ?? 0, duplicates.length + 1);
  }
  const rows = await listTransactions(db, filters);
  // A money view's total is its own rows added up, every one of them, not just the page shown
  // (polish 2026-12-18 A5). Money in also says what came in under spending categories: it's on Refunds.
  const total = money && !linked && !duplicates ? viewTotal(await listTransactions(db, { ...filters, limit: 100_000, offset: 0 })) : null;
  const notInMoneyIn =
    params.view === 'income' && total ? viewTotal(await listTransactions(db, { ...filters, ...moneyView(NOT_IN_MONEY_IN), limit: 100_000, offset: 0 })) : null;
  const refundsParams = new URLSearchParams(Object.entries(params).filter((e): e is [string, string] => Boolean(e[1]) && e[0] !== 'limit'));
  refundsParams.set('view', NOT_IN_MONEY_IN);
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
      {duplicates && (
        <div className="mb-4 rounded-xl border border-warn/40 bg-surface-2 p-3 text-sm" data-testid="duplicates-banner">
          <p className="font-medium">
            {shown.length === 0
              ? 'No possible duplicates in the last six months.'
              : `${shown.length} transactions look like a second copy of another: same account and amount, a day apart at most, a similar description.`}
          </p>
          {shown.length > 0 && <p className="mt-1 text-muted">Open one to delete it (if you added it by hand) or leave it out of reports.</p>}
          <Link href="/transactions" className="mt-2 inline-flex min-h-11 items-center font-medium text-accent">
            Show all transactions
          </Link>
        </div>
      )}
      {!linked && !duplicates && (
        <p className="-mt-2 mb-3 text-right text-sm">
          <Link href="/transactions?view=duplicates" className="inline-flex min-h-11 items-center text-accent">
            Possible duplicates
          </Link>
        </p>
      )}
      {!linked && <TransactionFilters
        accounts={accounts.filter((a) => !a.hidden).map((a) => ({ id: a.id, name: a.name, institutionName: a.institutionName, mask: a.mask, type: a.type }))}
        categoryOptions={categoryOptions}
        categoryId={category?.id}
        today={today}
        range={range}
      />}
      <Card>
        {total && total.count > 0 && (
          <div className="mb-3 flex items-baseline justify-between gap-3 rounded-xl bg-surface-2 px-3 py-2 text-sm" data-testid="view-total">
            <span className="text-muted">
              {total.count} transaction{total.count === 1 ? '' : 's'}, in all
            </span>
            <span className={`num shrink-0 whitespace-nowrap font-semibold ${amountTone(total.cents)}`}>{signedMoney(total.cents)}</span>
          </div>
        )}
        {notInMoneyIn && notInMoneyIn.count > 0 && (
          <p className="mb-3 px-1 text-xs text-muted" data-testid="not-in-money-in">
            Not in this list: {signedMoney(notInMoneyIn.cents)} that came back under spending categories ({notInMoneyIn.count}). Home, Cash flow and
            Reports count it as less spending, not as income.{' '}
            <Link href={`/transactions?${refundsParams.toString()}`} className="inline-flex min-h-11 items-center font-medium text-accent">
              See Refunds →
            </Link>
          </p>
        )}
        {shown.length === 0 ? (
          <Empty>{params.view === 'review' ? 'Nothing to review. Everything has a category. 🎉' : 'No transactions match.'}</Empty>
        ) : (
          <TransactionList
            rows={shown}
            categories={categories}
            highlight={linked ? new Set(linked) : undefined}
            showDates={sortsByDate(sort)}
            datesInRows={!sortsByDate(sort)}
            selectable
          />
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
