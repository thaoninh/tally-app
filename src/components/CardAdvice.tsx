'use client';

import { offline } from '@/lib/friendly-error';
import { Copy, RefreshCw, Sparkles } from 'lucide-react';
import { useState, useTransition } from 'react';
import { cardAdviceStatus, cardAdviceSuggestions } from '@/app/actions';
import { AiWaiting } from './AiWaiting';
import { AiText } from './AiText';
import { useAiState, type AiState } from './useAiState';
import { buttonClass } from './ui';

type Advice = { text: string; cached: boolean; createdAt: string; callsLeft: number };

/**
 * Gemini's read on the card fees (bug #34): is each fee worth it, which benefits look unused, and how
 * to get more. Without Gemini, the same prompt can be copied into any AI app.
 */
export function CardAdvice({
  prompt,
  geminiReady,
  dailyLimit,
  initial,
}: {
  prompt: string;
  geminiReady: boolean;
  dailyLimit: number;
  initial: AiState<Advice> | null;
}) {
  const [state, setState] = useAiState<Advice>(initial, cardAdviceStatus);
  const advice = state?.status === 'done' ? state.result : null;
  const running = state?.status === 'running';
  const [message, setMessage] = useState<string | null>(null);
  const [pending, start] = useTransition();

  const ask = (refresh: boolean) =>
    start(async () => {
      setMessage(null);
      const result = await cardAdviceSuggestions(refresh).catch(offline);
      if (result.ok) setState(result.data);
      else setMessage(result.error);
    });

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(prompt);
      setMessage('Copied. Paste it into any AI app.');
    } catch {
      setMessage('Could not copy automatically. Open “What is sent” below and copy the text by hand.');
    }
  };

  return (
    <div>
      <div className="flex flex-wrap gap-2">
        {geminiReady ? (
          !advice && (
            <button type="button" disabled={pending || running} onClick={() => ask(false)} className={buttonClass.primary}>
              <Sparkles className="size-4" aria-hidden /> {running ? 'Gemini is writing…' : pending ? 'Asking…' : 'Review my cards'}
            </button>
          )
        ) : (
          <p className="w-full rounded-xl bg-surface-2 px-3 py-2 text-xs text-muted">
            Reviews from Gemini are not set up here (add <code>GEMINI_API_KEY</code>). You can still copy the prompt into any AI app.
          </p>
        )}
        <button type="button" onClick={copy} className={buttonClass.secondary}>
          <Copy className="size-4" aria-hidden /> Copy prompt
        </button>
      </div>

      {running && <AiWaiting what="card review" />}
      {state?.status === 'failed' && (
        <p className="mt-3 text-sm text-neg" role="status">
          {state.error}
        </p>
      )}
      {advice && (
        <div className="mt-4">
          <AiText text={advice.text} testId="card-advice-text" />
          <p className="mt-2 flex items-center justify-between gap-2 text-xs text-muted">
            <span>
              AI-generated, not financial advice. Card benefits it lists come from what Gemini knows about the card, so check your card’s terms.{' '}
              {advice.callsLeft} of {dailyLimit} new answers left today.
            </span>
            <button
              type="button"
              disabled={pending || running || advice.callsLeft === 0}
              onClick={() => ask(true)}
              className="inline-flex min-h-11 shrink-0 items-center gap-1 font-medium text-accent disabled:opacity-50"
            >
              <RefreshCw className="size-3" aria-hidden /> New answer
            </button>
          </p>
        </div>
      )}

      <details className="mt-4 rounded-xl border border-line p-3 text-sm">
        <summary className="cursor-pointer font-medium">What is sent</summary>
        <p className="mt-2 text-xs text-muted">
          Only this text: each card’s name and bank, its fee, the benefits it paid back and what you bought on it by category, in whole dollars. No account numbers,
          dates, notes or your name. With Gemini it goes to Google; copying it sends nothing until you paste it somewhere.
        </p>
        <pre className="mt-2 max-h-48 overflow-auto whitespace-pre-wrap rounded-lg bg-surface-2 p-3 text-xs">{prompt}</pre>
      </details>
      {message && (
        <p className="mt-3 text-sm text-accent" role="status">
          {message}
        </p>
      )}
    </div>
  );
}
