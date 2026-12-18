'use client';

import { Pencil, Plus, X } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState, useTransition, type ReactNode } from 'react';
import { addMortgage, editMortgage, removeMortgage } from '@/app/actions';
import type { MortgageRow } from '@/server/loans';
import { useConfirm, useToast } from './Feedback';
import { buttonClass } from './ui';

const field = 'w-full rounded-xl border border-line bg-surface-2 px-3 py-2.5 text-base outline-none focus:border-accent sm:text-sm';

/** "1,798.65" or "$1798.65" → 179865 cents; null when it isn't a number. */
function toCents(text: string): number | null {
  const clean = text.replace(/[$,\s]/g, '');
  if (!clean) return null;
  const n = Number(clean);
  return Number.isFinite(n) ? Math.round(n * 100) : null;
}
const dollars = (cents: number) => (cents / 100).toFixed(2);

function Labeled({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <label className="block">
      <span className="mb-1 block text-sm font-medium">{label}</span>
      {children}
      {hint && <span className="mt-1 block text-xs text-muted">{hint}</span>}
    </label>
  );
}

export function MortgageButton({
  mortgage,
  properties,
  today,
}: {
  mortgage?: MortgageRow;
  properties: { id: number; name: string }[];
  today: string;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      {mortgage ? (
        <button type="button" className={buttonClass.ghost} onClick={() => setOpen(true)} aria-label={`Edit ${mortgage.name}`}>
          <Pencil className="size-4" aria-hidden /> Edit
        </button>
      ) : (
        <button type="button" className={buttonClass.secondary} onClick={() => setOpen(true)}>
          <Plus className="size-4" aria-hidden /> Add a mortgage
        </button>
      )}
      {open && <MortgageDialog mortgage={mortgage} properties={properties} today={today} onClose={() => setOpen(false)} />}
    </>
  );
}

function MortgageDialog({
  mortgage,
  properties,
  today,
  onClose,
}: {
  mortgage?: MortgageRow;
  properties: { id: number; name: string }[];
  today: string;
  onClose: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const router = useRouter();
  const [pending, start] = useTransition();
  const confirm = useConfirm();
  const toast = useToast();
  const [error, setError] = useState<string | null>(null);
  const [name, setName] = useState(mortgage?.name ?? '');
  const [lender, setLender] = useState(mortgage?.lender ?? '');
  const [propertyId, setPropertyId] = useState<string>(mortgage?.propertyId ? String(mortgage.propertyId) : '');
  // Editing starts from today's estimated balance; type the statement balance to correct it.
  const [balance, setBalance] = useState(mortgage ? dollars(mortgage.balanceCents) : '');
  const [balanceDate, setBalanceDate] = useState(today);
  const [rate, setRate] = useState(mortgage ? String(mortgage.ratePercent) : '');
  const [payment, setPayment] = useState(mortgage ? dollars(mortgage.paymentCents) : '');
  const [escrow, setEscrow] = useState(mortgage && mortgage.escrowCents ? dollars(mortgage.escrowCents) : '');
  const [day, setDay] = useState(mortgage ? String(mortgage.paymentDay) : '1');
  const [address, setAddress] = useState(mortgage?.home?.address ?? '');
  const [homeValue, setHomeValue] = useState(
    mortgage?.home?.manualValueCents ? dollars(mortgage.home.manualValueCents) : '',
  );

  useEffect(() => {
    const dialog = ref.current;
    if (dialog && !dialog.open) dialog.showModal();
  }, []);

  const save = () =>
    start(async () => {
      setError(null);
      const balanceCents = toCents(balance);
      const paymentCents = toCents(payment);
      const ratePercent = Number(rate.replace(/[%\s]/g, ''));
      if (balanceCents === null) return setError('Enter the balance you still owe');
      if (paymentCents === null) return setError('Enter the monthly principal and interest payment');
      if (!rate.trim() || !Number.isFinite(ratePercent)) return setError('Enter the interest rate, such as 6.25');
      const input = {
        name,
        lender: lender.trim() || null,
        ratePercent,
        paymentCents,
        escrowCents: toCents(escrow) ?? 0,
        paymentDay: Number(day),
        balanceCents,
        balanceDate,
        propertyId: propertyId ? Number(propertyId) : null,
        address: address.trim() || null,
        homeValueCents: toCents(homeValue),
      };
      const result = mortgage ? await editMortgage(mortgage.accountId, input) : await addMortgage(input);
      if (!result.ok) return setError(result.error);
      router.refresh();
      onClose();
    });

  const remove = async () => {
    if (!mortgage) return;
    const ok = await confirm({
      title: `Remove ${mortgage.name}?`,
      body: 'Its balance history goes too. Transactions are not affected.',
      confirmLabel: 'Remove',
      danger: true,
    });
    if (!ok) return;
    start(async () => {
      // The error goes in the sheet: a toast would sit under this modal sheet's backdrop.
      const result = await removeMortgage(mortgage.accountId).catch(() => ({
        ok: false as const,
        error: 'That didn’t work: Tally couldn’t reach the server. Check your connection and try again.',
      }));
      if (!result.ok) return setError(result.error);
      router.refresh();
      onClose();
      toast.success(`${mortgage.name} removed`);
    });
  };

  return (
    <dialog
      ref={ref}
      onClose={onClose}
      onClick={(e) => e.target === ref.current && onClose()}
      aria-label={mortgage ? `Edit ${mortgage.name}` : 'Add a mortgage'}
      className="sheet m-0 mt-auto max-h-[92dvh] w-full max-w-none overflow-hidden rounded-t-3xl bg-surface p-0 text-ink sm:m-auto sm:max-w-lg sm:rounded-3xl"
    >
      <form
        className="flex max-h-[92dvh] flex-col"
        onSubmit={(e) => {
          e.preventDefault();
          save();
        }}
      >
        <div className="flex items-center justify-between border-b border-line p-5">
          <h2 className="text-lg font-semibold">{mortgage ? `Edit ${mortgage.name}` : 'Add a mortgage'}</h2>
          <button type="button" onClick={onClose} aria-label="Close" title="Close" className="-mr-2 grid size-11 place-items-center rounded-lg text-muted hover:bg-surface-2">
            <X className="size-5" aria-hidden />
          </button>
        </div>
        <div className="flex-1 space-y-4 overflow-y-auto p-5">
          <div className="grid gap-4 sm:grid-cols-2">
            <Labeled label="Name">
              <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Home mortgage" className={field} autoFocus={!mortgage} />
            </Labeled>
            <Labeled label="Lender (optional)">
              <input value={lender} onChange={(e) => setLender(e.target.value)} placeholder="Rocket Mortgage" className={field} />
            </Labeled>
          </div>
          <Labeled label="It's for" hint="Mortgages for a business property show with that property in Cash flow.">
            <select value={propertyId} onChange={(e) => setPropertyId(e.target.value)} className={field}>
              <option value="">Our home</option>
              {properties.map((p) => (
                <option key={p.id} value={p.id}>
                  Business investment · {p.name}
                </option>
              ))}
            </select>
          </Labeled>
          <div className="grid grid-cols-2 gap-4">
            <Labeled label="Balance owed">
              <input inputMode="decimal" value={balance} onChange={(e) => setBalance(e.target.value)} placeholder="285,000.00" className={field} />
            </Labeled>
            <Labeled label="As of">
              <input type="date" value={balanceDate} max={today} onChange={(e) => setBalanceDate(e.target.value)} className={field} />
            </Labeled>
          </div>
          <p className="-mt-2 text-xs text-muted">
            From your latest statement. Tally lowers it on each due date; enter a new statement balance any time to correct it.
          </p>
          <div className="grid grid-cols-2 gap-4">
            <Labeled label="Interest rate (%)">
              <input inputMode="decimal" value={rate} onChange={(e) => setRate(e.target.value)} placeholder="6.25" className={field} />
            </Labeled>
            <Labeled label="Due day of month">
              <input inputMode="numeric" value={day} onChange={(e) => setDay(e.target.value)} placeholder="1" className={field} />
            </Labeled>
          </div>
          <div className="grid grid-cols-2 gap-4">
            <Labeled label="Principal & interest / month">
              <input inputMode="decimal" value={payment} onChange={(e) => setPayment(e.target.value)} placeholder="1,798.65" className={field} />
            </Labeled>
            <Labeled label="Escrow / month (optional)" hint="Taxes and insurance in the payment.">
              <input inputMode="decimal" value={escrow} onChange={(e) => setEscrow(e.target.value)} placeholder="0.00" className={field} />
            </Labeled>
          </div>
          <fieldset className="space-y-4 rounded-2xl border border-line p-4">
            <legend className="px-1 text-sm font-semibold">Home value (for net worth)</legend>
            <Labeled label="Address" hint="Tally gets RentCast's value and rent estimates monthly, and the county tax value quarterly.">
              <input
                value={address}
                onChange={(e) => setAddress(e.target.value)}
                placeholder="12 Oak St, Houston, TX 77002"
                autoComplete="street-address"
                className={field}
              />
            </Labeled>
            <Labeled
              label="Your own value (optional)"
              hint="For example from an appraisal. It's kept beside RentCast's and the county's values; on the Mortgages page you choose which one counts."
            >
              <input inputMode="decimal" value={homeValue} onChange={(e) => setHomeValue(e.target.value)} placeholder="450,000.00" className={field} />
            </Labeled>
          </fieldset>
          {error && (
            <p className="text-sm text-neg" role="alert">
              {error}
            </p>
          )}
        </div>
        <div className="pb-safe-pad flex justify-between gap-2 border-t border-line p-4">
          {mortgage ? (
            <button type="button" className={buttonClass.danger} disabled={pending} onClick={remove}>
              Remove
            </button>
          ) : (
            <span />
          )}
          <button className={buttonClass.primary} disabled={pending}>
            {pending ? 'Saving…' : 'Save'}
          </button>
        </div>
      </form>
    </dialog>
  );
}
