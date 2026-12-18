import { connectionHref } from './attention';

/**
 * Links from a notification to exactly the transactions it talks about (bug #21): the Transactions
 * page shows only those and highlights them.
 */

/** More than this and the link just shows the newest ones; a refresh rarely brings so many. */
export const MAX_LINKED_IDS = 200;

export function transactionsLink(ids: number[]): string {
  const unique = [...new Set(ids)].slice(0, MAX_LINKED_IDS);
  return unique.length === 0 ? '/transactions' : `/transactions?ids=${unique.join(',')}`;
}

/** Reads `?ids=1,2,3`, ignoring anything that isn't a positive whole number. */
export function parseIds(param: string | undefined): number[] {
  if (!param) return [];
  const ids = param
    .split(',')
    .map((s) => s.trim())
    .filter((s) => /^\d+$/.test(s))
    .map(Number)
    .filter((n) => n > 0 && Number.isSafeInteger(n));
  return [...new Set(ids)].slice(0, MAX_LINKED_IDS);
}

/** Notices that are about specific new transactions (see noticesFor in src/server/notify.ts). */
const TRANSACTION_TAG = /^(new|large)(-(\d+))?$/;
/** "Needs you to sign in" notices: `login-<connection id>`. */
const LOGIN_TAG = /^login-(\d+)$/;

/**
 * Where a saved notification should open. Notices saved before bug #21 linked to the plain
 * `/transactions` or `/review` list; send those to the transactions they were about instead.
 */
export function noticeHref(n: { id: number; url: string; tag: string | null }): string {
  // "<bank> needs you to sign in" opens that connection's row, with its Reconnect button (QA 2026-12-18 B6).
  const login = n.tag ? LOGIN_TAG.exec(n.tag) : null;
  if (login && n.url === '/accounts') return connectionHref(Number(login[1]));
  const match = n.tag ? TRANSACTION_TAG.exec(n.tag) : null;
  if (!match || n.url.includes('?')) return n.url;
  if (match[3]) return transactionsLink([Number(match[3])]);
  return `/transactions?notice=${n.id}`;
}
