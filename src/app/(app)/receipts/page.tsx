import Link from 'next/link';
import { ReceiptScanner, SavedReceipts, type CategoryOption } from '@/components/ReceiptScanner';
import { Card, PageHeader } from '@/components/ui';
import { getDb } from '@/db';
import { categoryLabel } from '@/lib/categories';
import { geminiConfigured } from '@/server/ai';
import { requireUser } from '@/server/auth';
import { myFeatures } from '@/server/features';
import { FeatureOff } from '@/components/Features';
import { listCategories } from '@/server/data';
import { listReceipts, transactionForReceipt } from '@/server/receipts';

export const metadata = { title: 'Receipts' };

const CATEGORY_TINTS = ['#10b981', '#eb6834', '#6366f1', '#f59e0b', '#0ea5e9', '#d946ef', '#f43f5e', '#22c55e', '#8b5cf6', '#0d9488'];

export default async function ReceiptsPage({ searchParams }: { searchParams: Promise<{ txn?: string }> }) {
  await requireUser();
  if (!(await myFeatures()).has('receipts')) return <FeatureOff feature="receipts" />;
  const db = await getDb();
  const params = await searchParams;
  const txnId = Number(params.txn);
  const [all, receipts, preset] = await Promise.all([
    listCategories(db),
    listReceipts(db),
    Number.isInteger(txnId) && txnId > 0 ? transactionForReceipt(db, txnId) : Promise.resolve(null),
  ]);
  const byId = new Map(all.map((c) => [c.id, c]));
  const categories: CategoryOption[] = all
    .filter((c) => c.kind === 'expense')
    // Each category its own tint, so a receipt's lines and breakdown are easy to tell apart.
    .map((c) => ({ id: c.id, label: categoryLabel(c, byId), emoji: c.emoji, color: CATEGORY_TINTS[c.id % CATEGORY_TINTS.length]! }))
    .sort((a, b) => a.label.localeCompare(b.label));
  const unmatched = receipts.filter((r) => r.transactionId === null && r.matchStatus !== 'looking').length;
  const looking = receipts.filter((r) => r.transactionId === null && r.matchStatus === 'looking').length;
  return (
    <>
      <PageHeader title="Receipts" subtitle={<Link href="/transactions" className="text-accent">← Transactions</Link>} />
      <div className="space-y-4">
        <Card title="Scan a receipt">
          <p className="mb-4 text-sm text-muted">
            Take a photo of a receipt (or choose a PDF). Tally reads each item and its price, suggests a category for each, and
            finds the card charge it belongs to. Saving splits that charge, so a Target run counts partly as groceries and partly
            as shopping everywhere in Tally. Tax and tip are spread in proportion. The photo isn&apos;t kept, only the items.
          </p>
          <ReceiptScanner
            key={preset?.id ?? 0}
            categories={categories}
            geminiReady={geminiConfigured()}
            preset={preset && { id: preset.id, date: preset.date, amountCents: preset.amountCents, name: preset.merchant ?? preset.name, accountName: preset.accountName }}
          />
        </Card>
        {receipts.length > 0 && (
          <Card>
            <details open={unmatched + looking > 0}>
              <summary className="cursor-pointer py-1 font-semibold">
                Saved receipts ({receipts.length}){looking > 0 && <span className="ml-2 text-sm font-normal text-muted">{looking} looking for a charge</span>}
                {unmatched > 0 && <span className="ml-2 text-sm font-normal text-warn">{unmatched} not matched</span>}
              </summary>
              <div className="mt-2">
                <SavedReceipts receipts={receipts} categories={categories} />
              </div>
            </details>
          </Card>
        )}
      </div>
    </>
  );
}
