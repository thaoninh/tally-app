import { asc } from 'drizzle-orm';
import type { Db } from '@/db';
import { accounts, categories, incomeSources, loanDetails, rules, transactions } from '@/db/schema';
import type { ExportData } from '@/lib/export';
import { getPlan } from './forecast';

/**
 * Everything "Export your data" writes, read with named columns only: never `plaid_items` (its access
 * tokens and cursors), `app_config`, sessions, passkeys or push subscriptions.
 */
export async function loadExport(db: Db): Promise<ExportData> {
  const [accountRows, categoryRows, ruleRows, incomeRows, transactionRows, mortgageRows, forecastPlan] = await Promise.all([
    db
      .select({
        id: accounts.id,
        name: accounts.name,
        nickname: accounts.nickname,
        officialName: accounts.officialName,
        mask: accounts.mask,
        type: accounts.type,
        subtype: accounts.subtype,
        institutionName: accounts.institutionName,
        balanceCents: accounts.balanceCents,
        availableCents: accounts.availableCents,
        limitCents: accounts.limitCents,
        hidden: accounts.hidden,
        plaidItemId: accounts.plaidItemId,
      })
      .from(accounts)
      .orderBy(asc(accounts.id)),
    db
      .select({ id: categories.id, name: categories.name, kind: categories.kind, area: categories.area, emoji: categories.emoji, parentId: categories.parentId })
      .from(categories)
      .orderBy(asc(categories.id)),
    db.select({ id: rules.id, match: rules.match, accountId: rules.accountId, categoryId: rules.categoryId }).from(rules).orderBy(asc(rules.id)),
    db
      .select({
        id: incomeSources.id,
        name: incomeSources.name,
        amountCents: incomeSources.amountCents,
        frequency: incomeSources.frequency,
        startDate: incomeSources.startDate,
        endDate: incomeSources.endDate,
        categoryId: incomeSources.categoryId,
        enabled: incomeSources.enabled,
      })
      .from(incomeSources)
      .orderBy(asc(incomeSources.id)),
    db
      .select({
        id: transactions.id,
        accountId: transactions.accountId,
        date: transactions.date,
        amountCents: transactions.amountCents,
        name: transactions.name,
        merchant: transactions.merchant,
        categoryId: transactions.categoryId,
        notes: transactions.notes,
        pending: transactions.pending,
        excluded: transactions.excluded,
        recurring: transactions.recurring,
        fixedCost: transactions.fixedCost,
        source: transactions.source,
      })
      .from(transactions)
      .orderBy(asc(transactions.date), asc(transactions.id)),
    db
      .select({
        accountId: loanDetails.accountId,
        lender: loanDetails.lender,
        ratePercent: loanDetails.ratePercent,
        paymentCents: loanDetails.paymentCents,
        escrowCents: loanDetails.escrowCents,
        paymentDay: loanDetails.paymentDay,
        statementBalanceCents: loanDetails.statementBalanceCents,
        statementDate: loanDetails.statementDate,
        propertyId: loanDetails.propertyId,
        homeAccountId: loanDetails.homeAccountId,
      })
      .from(loanDetails),
    getPlan(db),
  ]);
  return {
    accounts: accountRows.map(({ plaidItemId, ...a }) => ({ ...a, connected: plaidItemId !== null })),
    categories: categoryRows,
    rules: ruleRows,
    incomeSources: incomeRows,
    transactions: transactionRows,
    mortgages: mortgageRows,
    forecastPlan,
  };
}
