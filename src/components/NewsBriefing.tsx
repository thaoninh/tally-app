'use client';

import { offline } from '@/lib/friendly-error';
import { Copy, RefreshCw, Sparkles } from 'lucide-react';
import { useState, useTransition } from 'react';
import { newsBriefingStatus, newsPromptFor, newsSuggestions } from '@/app/actions';
import { AiWaiting } from './AiWaiting';
import { useAiState, type AiState } from './useAiState';
import { AiText } from './AiText';
import { buttonClass } from './ui';

type Loaded = { prompt: string; geminiReady: boolean; dailyLimit: number };
type Briefing = { text: string; cached: boolean; createdAt: string; callsLeft: number };

/** "Summarize my day": a short briefing from Gemini when set up, or the prompt to paste into any AI app. */
export function NewsBriefing({ geminiReady, initial }: { geminiReady: boolean; initial: AiState<Briefing> | null }) {
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [state, setState] = useAiState<Briefing>(initial, newsBriefingStatus);
  const briefing = state?.status === 'done' ? state.result : null;
  const running = state?.status === 'running';
  const [message, setMessage] = useState<string | null>(null);
  const [pending, start] = useTransition();

  const ask = (refresh: boolean) =>
    start(async () => {
      setMessage(null);
      const result = await newsSuggestions(refresh).catch(offline);
      if (result.ok) setState(result.data);
      else setMessage(result.error);
    });

  const copy = () => {
    setMessage(null);
    // Start the clipboard write inside the tap itself, with the text still on its way: Safari
    // refuses a clipboard write that starts after waiting on the server.
    const promptReady = (loaded ? Promise.resolve({ ok: true as const, data: loaded }) : newsPromptFor()).then((result) => {
      if (!result.ok) throw new Error(result.error);
      setLoaded(result.data);
      return result.data.prompt;
    });
    start(async () => {
      try {
        if (typeof ClipboardItem !== 'undefined' && navigator.clipboard?.write) {
          await navigator.clipboard.write([new ClipboardItem({ 'text/plain': promptReady.then((t) => new Blob([t], { type: 'text/plain' })) })]);
        } else {
          await navigator.clipboard.writeText(await promptReady);
        }
        setMessage('Copied. Paste it into any AI app for a written briefing.');
      } catch {
        const failed = await promptReady.then(() => null, (e: Error) => e.message);
        setMessage(failed ?? 'Could not copy automatically. Open “What is sent” below and copy it by hand.');
      }
    });
  };

  return (
    <div>
      <div className="flex flex-wrap gap-2">
        {geminiReady && (
          <button type="button" disabled={pending || running} onClick={() => ask(false)} className={buttonClass.primary}>
            <Sparkles className="size-4" aria-hidden /> {running ? 'Gemini is writing…' : pending ? 'Asking…' : briefing ? 'Show briefing' : 'Write my briefing'}
          </button>
        )}
        <button type="button" disabled={pending} onClick={copy} className={buttonClass.secondary}>
          <Copy className="size-4" aria-hidden /> Copy prompt for an AI app
        </button>
      </div>
      {!geminiReady && (
        <p className="mt-2 text-xs text-muted">A written briefing from Gemini needs <code>GEMINI_API_KEY</code> in Vercel. The highlights below work without it.</p>
      )}
      {running && <AiWaiting what="briefing" />}
      {state?.status === 'failed' && (
        <p className="mt-2 text-sm text-neg" role="status">
          {state.error}
        </p>
      )}
      {briefing && (
        <div className="mt-3">
          <AiText text={briefing.text} testId="news-briefing" />
          <p className="mt-2 flex items-center justify-between gap-2 text-xs text-muted">
            <span>AI-written, not financial advice. {briefing.cached ? 'Saved today.' : 'Just now.'} {briefing.callsLeft} new answers left today.</span>
            <button type="button" disabled={pending || running || briefing.callsLeft === 0} onClick={() => ask(true)} className="inline-flex min-h-11 shrink-0 items-center gap-1 font-medium text-accent disabled:opacity-50">
              <RefreshCw className="size-3" aria-hidden /> New answer
            </button>
          </p>
        </div>
      )}
      {loaded && (
        <details className="mt-3 rounded-xl border border-line p-3 text-sm">
          <summary className="cursor-pointer font-medium">What is sent</summary>
          <p className="mt-2 text-xs text-muted">Totals rounded to dollars, category names, tickers and headline titles. No account numbers, merchants, notes or your name.</p>
          <pre className="mt-2 max-h-48 overflow-auto whitespace-pre-wrap rounded-lg bg-surface-2 p-3 text-xs">{loaded.prompt}</pre>
        </details>
      )}
      {message && <p className="mt-2 text-sm text-accent" role="status">{message}</p>}
    </div>
  );
}
