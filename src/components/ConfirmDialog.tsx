'use client';

import { useEffect, useRef, type ReactNode } from 'react';
import { buttonClass } from './ui';

/** A small "Are you sure?" window. Shown while `open`; Cancel, Escape or a tap outside closes it. */
export function ConfirmDialog({
  open,
  title,
  children,
  confirmLabel,
  danger = false,
  busy = false,
  onConfirm,
  onCancel,
}: {
  open: boolean;
  title: string;
  children?: ReactNode;
  confirmLabel: string;
  danger?: boolean;
  busy?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    if (!open && dialog.open) dialog.close();
  }, [open]);
  return (
    <dialog
      ref={ref}
      onClose={onCancel}
      onClick={(e) => e.target === ref.current && onCancel()}
      aria-label={title}
      className="m-auto w-[min(92vw,24rem)] rounded-2xl bg-surface p-5 text-ink shadow-xl backdrop:bg-black/50"
    >
      <h2 className="text-base font-semibold">{title}</h2>
      {children && <div className="mt-2 text-sm text-muted">{children}</div>}
      <div className="mt-5 flex justify-end gap-2">
        <button type="button" className={buttonClass.secondary} onClick={onCancel} disabled={busy}>
          Cancel
        </button>
        <button type="button" className={danger ? buttonClass.danger : buttonClass.primary} onClick={onConfirm} disabled={busy} autoFocus>
          {busy ? 'Saving…' : confirmLabel}
        </button>
      </div>
    </dialog>
  );
}
