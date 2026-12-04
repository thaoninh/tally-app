'use client';

import { Check, ChevronDown, LayoutGrid, X } from 'lucide-react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { money } from '@/lib/format';

export type SwitcherAccount = {
  id: number;
  name: string;
  /** "Individual", "401(k)" and so on. */
  kind: string;
  mask: string | null;
  balanceCents: number;
  /** The brokerage the account is held at; accounts are grouped by it. */
  group: string;
  /** The brokerage's color. */
  color: string;
};

const tint = (color: string, percent: number) => `color-mix(in srgb, ${color} ${percent}%, var(--surface))`;
/** The brokerage color, darkened or lightened toward the text color so it reads in both themes. */
const readable = (color: string) => `color-mix(in srgb, ${color} 75%, var(--ink))`;

function Dot({ color, size = 'size-3' }: { color: string; size?: string }) {
  return <span className={`${size} shrink-0 rounded-full`} style={{ background: color }} aria-hidden />;
}

/** Chooses which investment account to look at: a colored picker, grouped by brokerage. */
export function AccountSwitcher({ accounts, selectedId }: { accounts: SwitcherAccount[]; selectedId: number | null }) {
  const router = useRouter();
  const path = usePathname();
  const params = useSearchParams();
  const ref = useRef<HTMLDialogElement>(null);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    const dialog = ref.current;
    if (open && dialog && !dialog.open) dialog.showModal();
  }, [open]);

  const groups = [...new Set(accounts.map((a) => a.group))].map((group) => {
    const list = accounts.filter((a) => a.group === group);
    return { group, color: list[0]!.color, list, total: list.reduce((s, a) => s + a.balanceCents, 0) };
  });
  const selected = accounts.find((a) => a.id === selectedId) ?? null;
  const total = accounts.reduce((s, a) => s + a.balanceCents, 0);

  const choose = (id: number | null) => {
    // Keep the chosen period and benchmark when switching accounts.
    const next = new URLSearchParams(params);
    if (id === null) next.delete('account');
    else next.set('account', String(id));
    const query = next.toString();
    setOpen(false);
    router.push(query ? `${path}?${query}` : path);
  };

  const rowClass = 'flex min-h-12 w-full items-center gap-3 px-3 py-2.5 text-left transition hover:brightness-95';

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-haspopup="dialog"
        className="card mb-4 flex w-full items-center gap-3 p-3 text-left transition hover:shadow-md sm:max-w-xl"
        style={{
          // An inset shadow follows the card's rounded corners, unlike a thick border.
          boxShadow: `inset 6px 0 0 ${selected?.color ?? 'var(--accent)'}`,
          background: selected ? tint(selected.color, 10) : undefined,
        }}
      >
        <span
          className="grid size-10 shrink-0 place-items-center rounded-full text-white"
          style={{ background: selected?.color ?? 'var(--accent)' }}
          aria-hidden
        >
          {selected ? <span className="text-sm font-bold">{selected.group.slice(0, 1).toUpperCase()}</span> : <LayoutGrid className="size-5" />}
        </span>
        <span className="min-w-0 flex-1">
          <span className="block text-[11px] font-medium uppercase tracking-wide text-muted">Account</span>
          <span className="block truncate font-semibold">{selected ? selected.name : 'All accounts'}</span>
          <span className="block truncate text-xs text-muted">
            {selected ? `${selected.group} · ${selected.kind}${selected.mask ? ` ••${selected.mask}` : ''}` : `${accounts.length} accounts`}
          </span>
        </span>
        <span className="num shrink-0 text-right font-semibold">{money(selected ? selected.balanceCents : total)}</span>
        <ChevronDown className="size-5 shrink-0 text-muted" aria-hidden />
      </button>

      {open && (
        <dialog
          ref={ref}
          onClose={() => setOpen(false)}
          onClick={(e) => e.target === ref.current && setOpen(false)}
          aria-label="Choose an account"
          className="sheet m-0 mt-auto max-h-[92dvh] w-full max-w-none overflow-hidden rounded-t-3xl bg-surface p-0 text-ink sm:m-auto sm:max-w-lg sm:rounded-3xl"
        >
          <div className="flex max-h-[92dvh] flex-col">
            <div className="flex items-center gap-3 border-b border-line p-4">
              <p className="flex-1 text-lg font-semibold">Choose an account</p>
              <button type="button" onClick={() => setOpen(false)} aria-label="Close" className="-mr-2 rounded-lg p-2 text-muted hover:bg-surface-2">
                <X className="size-5" />
              </button>
            </div>

            <div className="flex-1 space-y-3 overflow-y-auto p-4">
              <button
                type="button"
                onClick={() => choose(null)}
                aria-current={selected === null}
                className={`${rowClass} overflow-hidden rounded-2xl border border-line`}
                style={{ background: selected === null ? tint('var(--accent)', 14) : 'var(--surface-2)' }}
              >
                <span className="flex -space-x-1" aria-hidden>
                  {groups.slice(0, 4).map((g) => (
                    <span key={g.group} className="size-4 rounded-full border-2 border-surface" style={{ background: g.color }} />
                  ))}
                </span>
                <span className="min-w-0 flex-1 font-semibold">All accounts</span>
                <span className="num font-semibold">{money(total)}</span>
                {selected === null && <Check className="size-4 text-accent" aria-hidden />}
              </button>

              {groups.map((g) => (
                <section key={g.group} className="overflow-hidden rounded-2xl border" style={{ borderColor: tint(g.color, 40), background: tint(g.color, 6) }}>
                  <h3
                    className="flex items-center gap-2 px-3 py-2 text-sm font-bold"
                    style={{ background: tint(g.color, 22), color: readable(g.color) }}
                  >
                    <Dot color={g.color} />
                    <span className="flex-1 truncate">{g.group}</span>
                    <span className="num">{money(g.total)}</span>
                  </h3>
                  <ul>
                    {g.list.map((a) => {
                      const active = a.id === selectedId;
                      return (
                        <li key={a.id} className="border-t" style={{ borderColor: tint(g.color, 18) }}>
                          <button
                            type="button"
                            onClick={() => choose(a.id)}
                            aria-current={active}
                            className={rowClass}
                            style={{ background: active ? tint(g.color, 24) : undefined, boxShadow: active ? `inset 4px 0 0 ${g.color}` : undefined }}
                          >
                            <span className="min-w-0 flex-1">
                              <span className="block truncate font-medium">{a.name}</span>
                              <span className="block truncate text-xs text-muted">
                                {a.kind}
                                {a.mask ? ` ••${a.mask}` : ''}
                              </span>
                            </span>
                            <span className="num shrink-0 font-semibold">{money(a.balanceCents)}</span>
                            {active && <Check className="size-4 shrink-0" style={{ color: readable(g.color) }} aria-hidden />}
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                </section>
              ))}
            </div>
          </div>
        </dialog>
      )}
    </>
  );
}
