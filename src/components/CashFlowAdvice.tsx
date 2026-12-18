'use client';

import { offline } from '@/lib/friendly-error';
import { Copy, Download, RefreshCw, Sparkles, Star, X } from 'lucide-react';
import { useEffect, useRef, useState, useTransition } from 'react';
import { cashFlowPromptFor, cashFlowSuggestions, cashFlowSuggestionsStatus } from '@/app/actions';
import { AiWaiting } from './AiWaiting';
import { useAiState } from './useAiState';
import { AiText } from './AiText';
import { buttonClass } from './ui';

type Loaded = { prompt: string | null; geminiReady: boolean; dailyLimit: number };
type Advice = { text: string; cached: boolean; createdAt: string; callsLeft: number };

/**
 * Ideas for a better cash flow, from Gemini or any AI app. Opens from a star in the corner of a tile
 * (`corner`) or from a labelled button (`button`).
 */
export function CashFlowAdvice({
  periodKey,
  label,
  variant = 'corner',
}: {
  periodKey: string;
  label: string;
  variant?: 'corner' | 'button';
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const [open, setOpen] = useState(false);
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [state, setState] = useAiState<Advice>(null, () => cashFlowSuggestionsStatus(periodKey));
  const advice = state?.status === 'done' ? state.result : null;
  const running = state?.status === 'running';
  const [message, setMessage] = useState<string | null>(null);
  const [pending, start] = useTransition();

  useEffect(() => {
    const dialog = ref.current;
    if (open && dialog && !dialog.open) dialog.showModal();
  }, [open]);

  const show = () => {
    setOpen(true);
    setMessage(null);
    start(async () => {
      const result = await cashFlowPromptFor(periodKey).catch(offline);
      if (result.ok) {
        setLoaded(result.data);
        setState(result.data.state);
      } else setMessage(result.error);
    });
  };

  const close = () => {
    setOpen(false);
    setState(null);
    setLoaded(null);
    setMessage(null);
  };

  const ask = (refresh: boolean) =>
    start(async () => {
      setMessage(null);
      const result = await cashFlowSuggestions(periodKey, refresh).catch(offline);
      if (result.ok) setState(result.data);
      else setMessage(result.error);
    });

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(loaded?.prompt ?? '');
      setMessage('Copied. Paste it into any AI app.');
    } catch {
      setMessage('Could not copy automatically. Open “What is sent” below and copy the text by hand.');
    }
  };

  const download = () => {
    const url = URL.createObjectURL(new Blob([loaded?.prompt ?? ''], { type: 'text/plain' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = `tally-cash-flow-${periodKey}.txt`;
    link.click();
    URL.revokeObjectURL(url);
  };

  const prompt = loaded?.prompt ?? null;

  return (
    <>
      {variant === 'corner' ? (
        <button
          type="button"
          onClick={show}
          aria-label={`Ideas to improve cash flow for ${label}`}
          title="Ideas to improve your cash flow"
          className="absolute right-8 top-2.5 rounded-md p-0.5 text-muted transition hover:text-accent"
        >
          <Star className="size-4" aria-hidden />
        </button>
      ) : (
        <button type="button" onClick={show} className={buttonClass.secondary}>
          <Star className="size-4" aria-hidden /> Ideas to improve
        </button>
      )}
      {open && (
        <dialog
          ref={ref}
          onClose={close}
          onClick={(e) => e.target === ref.current && close()}
          aria-label="Ideas to improve cash flow"
          className="sheet m-0 mt-auto max-h-[92dvh] w-full max-w-none overflow-hidden rounded-t-3xl bg-surface p-0 text-ink sm:m-auto sm:max-w-lg sm:rounded-3xl"
        >
          <div className="flex max-h-[92dvh] flex-col">
            <div className="flex items-start gap-3 border-b border-line p-5">
              <div className="min-w-0 flex-1">
                <p className="text-lg font-semibold">Ideas to improve your cash flow</p>
                <p className="text-sm text-muted">{label}</p>
              </div>
              <button type="button" onClick={close} aria-label="Close" className="-mr-2 -mt-1 rounded-lg p-2 text-muted hover:bg-surface-2">
                <X className="size-5" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-5">
              {!loaded && pending && <p className="text-sm text-muted" role="status">Getting ready…</p>}
              {loaded && !prompt && (
                <p className="text-sm">There is no money in or out in {label} yet.</p>
              )}
              {prompt && (
                <>
                  <div className="flex flex-wrap gap-2">
                    {loaded?.geminiReady ? (
                      <button type="button" disabled={pending || running} onClick={() => ask(false)} className={buttonClass.primary}>
                        <Sparkles className="size-4" aria-hidden /> {running ? 'Gemini is writing…' : pending ? 'Asking…' : advice ? 'Show again' : 'Get suggestions'}
                      </button>
                    ) : (
                      <p className="w-full rounded-xl bg-surface-2 px-3 py-2 text-xs text-muted">
                        Suggestions from Gemini are not set up here (add <code>GEMINI_API_KEY</code>). You can still copy the prompt into any AI app.
                      </p>
                    )}
                    <button type="button" onClick={copy} className={buttonClass.secondary}>
                      <Copy className="size-4" aria-hidden /> Copy prompt
                    </button>
                    <button type="button" onClick={download} className={buttonClass.secondary}>
                      <Download className="size-4" aria-hidden /> Download
                    </button>
                  </div>

                  {running && <AiWaiting what="ideas" />}
                  {state?.status === 'failed' && (
                    <p className="mt-3 text-sm text-neg" role="status">
                      {state.error}
                    </p>
                  )}
                  {advice && (
                    <div className="mt-4">
                      <AiText text={advice.text} testId="advice-text" />
                      <p className="mt-2 flex items-center justify-between gap-2 text-xs text-muted">
                        <span>
                          AI-generated ideas, not financial advice.{' '}
                          {advice.cached ? 'Saved answer.' : 'Just now.'} {advice.callsLeft} of {loaded?.dailyLimit} new answers left today.
                        </span>
                        <button
                          type="button"
                          disabled={pending || running || advice.callsLeft === 0}
                          onClick={() => ask(true)}
                          className="inline-flex shrink-0 items-center gap-1 font-medium text-accent disabled:opacity-50"
                        >
                          <RefreshCw className="size-3" aria-hidden /> New answer
                        </button>
                      </p>
                    </div>
                  )}

                  <details className="mt-4 rounded-xl border border-line p-3 text-sm">
                    <summary className="cursor-pointer font-medium">What is sent</summary>
                    <p className="mt-2 text-xs text-muted">
                      Only this text: totals and percentages for the period, spending categories, merchant names with how many payments, and
                      amounts rounded to whole dollars. No account numbers, bank descriptions, notes, dates or your name. With Gemini it goes to Google; copying it sends nothing until
                      you paste it somewhere.
                    </p>
                    <pre className="mt-2 max-h-48 overflow-auto whitespace-pre-wrap rounded-lg bg-surface-2 p-3 text-xs">{prompt}</pre>
                  </details>
                </>
              )}
              {message && <p className="mt-3 text-sm text-accent" role="status">{message}</p>}
            </div>
          </div>
        </dialog>
      )}
    </>
  );
}
