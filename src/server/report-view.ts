import { accountDisplayName } from '@/lib/account-names';
import type { Db } from '@/db';
import { categoryLabel } from '@/lib/categories';
import { filterReport, type Lookup, type ReportQuery } from '@/lib/report';
import { listAccounts, listCategories } from './data';
import { reportRows } from './reports';

/** Everything a report view needs: its rows (filters and tab applied) and how to name things. */
export async function loadReport(db: Db, query: ReportQuery) {
  const [rows, categoryList, accountList] = await Promise.all([reportRows(db, query.from, query.to), listCategories(db), listAccounts(db)]);
  const byId = new Map(categoryList.map((c) => [c.id, c]));
  const accountsById = new Map(accountList.map((a) => [a.id, a]));
  const look: Lookup & { categoryLabel: (id: number) => string } = {
    category: (id) => {
      const c = byId.get(id);
      return c && { name: categoryLabel(c, byId), emoji: c.emoji };
    },
    categoryLabel: (id) => {
      const c = byId.get(id);
      return c ? categoryLabel(c, byId) : '';
    },
    account: (id) => {
      const a = accountsById.get(id);
      return a && accountDisplayName(a);
    },
  };
  return { all: rows, rows: filterReport(rows, query, query.tab), filtered: filterReport(rows, query), categoryList, accountList, look };
}
