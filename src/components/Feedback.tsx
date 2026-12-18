'use client';

import { NETWORK_ERROR } from '@/lib/friendly-error';
import { CheckCircle2, AlertTriangle, X } from 'lucide-react';
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { typedMatches } from '@/lib/type-to-confirm';
import { addToast, TOAST_STACK_POSITION, toastClosesOnTap, toastLifetime, type ToastTone } from '@/lib/toast';
import { buttonClass } from './ui';

/**
 * In-app feedback that never depends on the browser's own pop-ups.
 *
 * `window.confirm`, `window.prompt` and `window.alert` return false/null (or are suppressed) in
 * in-app browsers, some installed home-screen apps and automated browsers, so a button that relied on
 * them silently did nothing (Income Remove, category and bug trash, account nickname). Use these
 * instead:
 *
 * - `useToast()` → `toast.error(text)` / `toast.success(text)`: a short message, at the top on a phone
 *   and the bottom on a laptop. A success goes after 2.5 s (or a tap), an error stays until closed
 *   (`toastLifetime`); the same message already showing is replaced, not stacked (`addToast`).
 * - `useConfirm()` → `await confirm({ title, body, confirmLabel, danger, typeToConfirm })` → boolean.
 * - `usePrompt()` → `await prompt({ title, label, initial })` → the text, or null when cancelled.
 * - `useAction()` → runs a server action and shows its error (or a thrown error) as a toast, so a
 *   failure is never silent.
 *
 * `FeedbackProvider` is mounted once in the root layout.
 */

export type { ToastTone };
type Toast = { id: number; tone: ToastTone; text: string; action?: { label: string; run: () => void } };

export type ConfirmOptions = {
  title: string;
  body?: ReactNode;
  confirmLabel?: string;
  cancelLabel?: string;
  danger?: boolean;
  /** When set, the confirm button stays disabled until this exact text is typed. */
  typeToConfirm?: string;
};

export type PromptOptions = {
  title: string;
  label?: string;
  body?: ReactNode;
  initial?: string;
  placeholder?: string;
  confirmLabel?: string;
};

type Ask =
  | ({ kind: 'confirm'; resolve: (ok: boolean) => void } & ConfirmOptions)
  | ({ kind: 'prompt'; resolve: (text: string | null) => void } & PromptOptions);

type FeedbackApi = {
  toast: {
    show: (tone: ToastTone, text: string, action?: Toast['action']) => void;
    success: (text: string, action?: Toast['action']) => void;
    error: (text: string) => void;
    info: (text: string, action?: Toast['action']) => void;
  };
  confirm: (options: ConfirmOptions) => Promise<boolean>;
  prompt: (options: PromptOptions) => Promise<string | null>;
};

const FeedbackContext = createContext<FeedbackApi | null>(null);

/** Used when a component renders outside the provider (tests, a stray page): still never silent. */
const fallback: FeedbackApi = {
  toast: {
    show: (_tone, text) => console.warn(text),
    success: (text) => console.info(text),
    error: (text) => console.error(text),
    info: (text) => console.info(text),
  },
  confirm: async () => false,
  prompt: async () => null,
};

let nextId = 1;

export function FeedbackProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [ask, setAsk] = useState<Ask | null>(null);

  const dismiss = useCallback((id: number) => setToasts((list) => list.filter((t) => t.id !== id)), []);
  const show = useCallback(
    (tone: ToastTone, text: string, action?: Toast['action']) => {
      const id = nextId++;
      // The same message already showing is replaced (its timer starts again), never stacked.
      setToasts((list) => addToast(list, { id, tone, text, action }));
      // A success goes quickly, Undo leaves time to tap it, an error stays until closed.
      const lifetime = toastLifetime(tone, Boolean(action));
      if (lifetime !== null) window.setTimeout(() => dismiss(id), lifetime);
    },
    [dismiss],
  );

  const api = useMemo<FeedbackApi>(
    () => ({
      toast: {
        show,
        success: (text, action) => show('success', text, action),
        error: (text) => show('error', text),
        info: (text, action) => show('info', text, action),
      },
      // Opened from a timer, never synchronously: called inside startTransition before any await,
      // a state update would be held until the transition ends, and the transition is waiting for
      // this answer, so the dialog would never show (QA 2026-12-17: large-amount confirm stuck).
      confirm: (options) => new Promise<boolean>((resolve) => window.setTimeout(() => setAsk({ kind: 'confirm', resolve, ...options }), 0)),
      prompt: (options) => new Promise<string | null>((resolve) => window.setTimeout(() => setAsk({ kind: 'prompt', resolve, ...options }), 0)),
    }),
    [show],
  );

  // The stack lives in the browser's top layer (a manual popover), re-shown whenever a toast is
  // added, so it shows above an open modal <dialog> (sheets, confirms) instead of under its backdrop.
  const stackRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const stack = stackRef.current;
    if (!stack || typeof stack.showPopover !== 'function') return;
    try {
      if (stack.matches(':popover-open')) stack.hidePopover();
      if (toasts.length > 0) stack.showPopover();
    } catch {
      // Older browsers without popover support: the stack still shows as fixed page content.
    }
  }, [toasts]);

  return (
    <FeedbackContext.Provider value={api}>
      {children}
      {ask && <AskDialog ask={ask} onDone={() => setAsk(null)} />}
      <div
        ref={stackRef}
        popover="manual"
        aria-live="polite"
        className={`pointer-events-none fixed inset-x-0 ${TOAST_STACK_POSITION} z-[60] m-0 flex w-full max-w-none flex-col items-center gap-2 overflow-visible border-0 bg-transparent p-0 px-4`}
      >
        {toasts.map((t) => {
          const box = `pointer-events-auto flex w-full max-w-sm items-start gap-2 rounded-xl border px-3 py-2.5 text-left text-sm shadow-lg ${
            t.tone === 'error' ? 'border-neg/40 bg-surface text-neg' : 'border-line bg-surface text-ink'
          }`;
          const icon =
            t.tone === 'error' ? (
              <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden />
            ) : (
              <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-pos" aria-hidden />
            );
          // A plain "Saved" closes with a tap anywhere: no × taking room, so it fits on one line.
          if (toastClosesOnTap(t.tone, Boolean(t.action))) {
            return (
              <div key={t.id} role="status" className="flex w-full justify-center">
                <button type="button" title="Tap to close" className={box} onClick={() => dismiss(t.id)}>
                  {icon}
                  <span className="flex-1">{t.text}</span>
                </button>
              </div>
            );
          }
          return (
            <div key={t.id} role={t.tone === 'error' ? 'alert' : 'status'} className={box}>
              {icon}
              <span className="flex-1">{t.text}</span>
              {t.action && (
                <button
                  type="button"
                  className="shrink-0 font-semibold text-accent"
                  onClick={() => {
                    t.action?.run();
                    dismiss(t.id);
                  }}
                >
                  {t.action.label}
                </button>
              )}
              <button type="button" aria-label="Dismiss" className="-my-2.5 -mr-2 grid size-10 shrink-0 place-items-center text-muted" onClick={() => dismiss(t.id)}>
                <X className="size-4" aria-hidden />
              </button>
            </div>
          );
        })}
      </div>
    </FeedbackContext.Provider>
  );
}

function AskDialog({ ask, onDone }: { ask: Ask; onDone: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const [text, setText] = useState(ask.kind === 'prompt' ? (ask.initial ?? '') : '');
  const settled = useRef(false);

  useEffect(() => {
    const dialog = ref.current;
    if (dialog && !dialog.open) dialog.showModal();
  }, []);

  const finish = (ok: boolean) => {
    if (settled.current) return;
    settled.current = true;
    if (ask.kind === 'confirm') ask.resolve(ok);
    else ask.resolve(ok ? text : null);
    ref.current?.close();
    onDone();
  };

  const needsTyping = ask.kind === 'confirm' && ask.typeToConfirm;
  const blocked = needsTyping ? !typedMatches(text, ask.typeToConfirm ?? '') : false;
  const danger = ask.kind === 'confirm' && ask.danger;

  return (
    <dialog
      ref={ref}
      onClose={() => finish(false)}
      onClick={(e) => e.target === ref.current && finish(false)}
      aria-label={ask.title}
      className="m-auto w-[min(92vw,24rem)] rounded-2xl bg-surface p-5 text-ink shadow-xl backdrop:bg-black/50"
    >
      <form
        method="dialog"
        onSubmit={(e) => {
          e.preventDefault();
          if (!blocked) finish(true);
        }}
      >
        <h2 className="text-base font-semibold">{ask.title}</h2>
        {ask.body && <div className="mt-2 text-sm text-muted">{ask.body}</div>}
        {ask.kind === 'prompt' && (
          <label className="mt-3 block text-sm">
            {ask.label && <span className="mb-1 block font-medium">{ask.label}</span>}
            <input
              autoFocus
              value={text}
              placeholder={ask.placeholder}
              onChange={(e) => setText(e.target.value)}
              className="w-full rounded-xl border border-line bg-bg px-3 py-2.5 text-base sm:text-sm"
            />
          </label>
        )}
        {needsTyping && (
          <label className="mt-3 block text-sm">
            <span className="mb-1 block">
              Type <strong className="font-semibold text-ink">{ask.typeToConfirm}</strong> to confirm
            </span>
            <input
              autoFocus
              value={text}
              autoComplete="off"
              autoCapitalize="off"
              onChange={(e) => setText(e.target.value)}
              className="w-full rounded-xl border border-line bg-bg px-3 py-2.5 text-base sm:text-sm"
            />
          </label>
        )}
        <div className="mt-5 flex justify-end gap-2">
          <button type="button" className={buttonClass.secondary} onClick={() => finish(false)}>
            {(ask.kind === 'confirm' && ask.cancelLabel) || 'Cancel'}
          </button>
          <button
            type="submit"
            className={danger ? buttonClass.dangerFilled : buttonClass.primary}
            disabled={blocked}
            autoFocus={ask.kind === 'confirm' && !needsTyping}
          >
            {ask.confirmLabel ?? (ask.kind === 'prompt' ? 'Save' : 'OK')}
          </button>
        </div>
      </form>
    </dialog>
  );
}

function useFeedback(): FeedbackApi {
  return useContext(FeedbackContext) ?? fallback;
}

export function useToast() {
  return useFeedback().toast;
}

export function useConfirm() {
  return useFeedback().confirm;
}

export function usePrompt() {
  return useFeedback().prompt;
}

type Result<T> = { ok: true; data: T } | { ok: false; error: string };

/**
 * Runs a server action and makes sure a failure is seen: `{ ok: false }` and thrown errors both show
 * an error toast. Returns the data on success, otherwise undefined.
 *
 *   const act = useAction();
 *   const done = await act(() => removeCategory(id), { success: 'Category deleted' });
 */
export function useAction() {
  const { toast } = useFeedback();
  return useCallback(
    async <T,>(work: () => Promise<Result<T>>, options: { success?: string; failure?: string } = {}): Promise<{ ok: true; data: T } | { ok: false }> => {
      try {
        const result = await work();
        if (!result.ok) {
          toast.error(result.error || options.failure || 'That didn’t work. Please try again.');
          return { ok: false };
        }
        if (options.success) toast.success(options.success);
        return result;
      } catch (error) {
        console.error(error);
        toast.error(options.failure ?? NETWORK_ERROR);
        return { ok: false };
      }
    },
    [toast],
  );
}
