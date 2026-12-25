import Link from 'next/link';
import { pickerLabels } from '@/lib/account-names';
import { money, shortDate, signedMoney } from '@/lib/format';
import { CHANGE_RANGES, type AccountChange, type NetWorthChange } from '@/lib/net-worth-change';
import { addDays } from '@/lib/periods';
import type { AccountType } from '@/db/schema';
import { Card, Money } from './ui';

type Account = { id: number; name: string; institutionName: string | null; mask: string | null; type: AccountType; hidden: boolean; balanceCents: number };

/** Rows shown before "Show N more". */
const SHOWN = 5;

/** Where a line leads: the account's transactions since that day, or the page its value comes from. */
function hrefFor(a: Account, from: string, today: string): string {
  if (a.type === 'investment' || a.type === 'retirement') return `/investments?account=${a.id}`;
  if (a.type === 'real_estate' || a.type === 'loan') return '/mortgages';
  return `/transactions?account=${a.id}&from=${addDays(from, 1)}&to=${today}`;
}

function Row({ c, account, label, from, today }: { c: AccountChange; account: Account; label: string; from: string; today: string }) {
  return (
    <li>
      <Link href={hrefFor(account, from, today)} className="-mx-2 flex min-h-11 items-center justify-between gap-3 rounded-lg px-2 py-2 hover:bg-surface-2">
        <span className="min-w-0">
          <span className="block break-words text-sm font-medium">{label}</span>
          <span className="block text-xs text-muted">
            {c.addedOn ? `New to Tally on ${shortDate(c.addedOn)}` : `${money(c.startCents)} → ${money(c.endCents)}`}
            {!c.addedOn && ` · biggest move ${signedMoney(c.biggest.cents)} on ${shortDate(c.biggest.date)}`}
          </span>
        </span>
        <Money cents={c.changeCents} signed colored className="shrink-0 font-semibold" />
      </Link>
    </li>
  );
}

/** Accounts → What changed (bug #40): net worth's change since a day, by account, adding up to the total. */
export function NetWorthChanges({ change, accounts, days, today }: { change: NetWorthChange | null; accounts: Account[]; days: number; today: string }) {
  const labels = pickerLabels(accounts);
  const byId = new Map(accounts.map((a) => [a.id, a]));
  const hidden = accounts.filter((a) => a.hidden && a.balanceCents !== 0);
  const rows = (list: AccountChange[]) =>
    list.map((c) => <Row key={c.accountId} c={c} account={byId.get(c.accountId)!} label={labels.get(c.accountId)!} from={change!.from} today={today} />);
  return (
    <div id="net-worth-change" className="mb-4 scroll-mt-20 rounded-2xl transition">
      <Card title="What changed" action={change ? <Money cents={change.changeCents} hero signed colored className="text-lg font-bold" /> : undefined}>
        <nav aria-label="Compare net worth with" className="mb-3 flex flex-wrap gap-2">
          {CHANGE_RANGES.map((r) => (
            <Link
              key={r.key}
              href={`/accounts?change=${r.key}`}
              scroll={false}
              aria-current={r.days === days ? 'page' : undefined}
              className="inline-flex min-h-11 items-center rounded-full border border-line px-3 text-sm font-medium text-muted hover:text-ink aria-[current=page]:border-accent aria-[current=page]:bg-accent-soft aria-[current=page]:text-accent"
            >
              {r.label}
            </Link>
          ))}
        </nav>
        {!change ? (
          <p className="text-sm text-muted">Nothing to compare with yet. Balances are recorded on each refresh, so changes show from tomorrow.</p>
        ) : (
          <>
            <p className="text-sm text-muted">
              Net worth went from {money(change.startCents)} on {shortDate(change.from)} to {money(change.endCents)} now.
              {change.accounts.length > 0 ? ' By account, biggest first:' : ' No account’s balance changed.'}
            </p>
            {change.accounts.length > 0 && <ul className="mt-2 divide-y divide-line">{rows(change.accounts.slice(0, SHOWN))}</ul>}
            {change.accounts.length > SHOWN && (
              <details className="border-t border-line">
                <summary className="flex min-h-11 cursor-pointer items-center text-sm font-medium text-accent">Show {change.accounts.length - SHOWN} more</summary>
                <ul className="divide-y divide-line">{rows(change.accounts.slice(SHOWN))}</ul>
              </details>
            )}
          </>
        )}
        {hidden.length > 0 && (
          <p className="mt-2 border-t border-line pt-2 text-xs text-muted">
            Hidden accounts aren’t counted, in past months either, so hiding one moves net worth by its balance:{' '}
            {hidden.map((a) => `${labels.get(a.id)} (${money(a.balanceCents)})`).join(', ')}.
          </p>
        )}
      </Card>
    </div>
  );
}
