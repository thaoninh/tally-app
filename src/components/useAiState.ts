'use client';

import { useEffect, useRef, useState } from 'react';

/** Where a Gemini answer stands, as the server actions send it (see `src/server/ai-requests.ts`). */
export type AiState<T> =
  | { status: 'none' }
  | { status: 'running'; startedAt: string }
  | { status: 'failed'; error: string }
  | { status: 'done'; result: T };

type Result<T> = { ok: true; data: AiState<T> } | { ok: false; error: string };

/** How often to look again while Gemini is writing in the background. */
const POLL_MS = 5000;

/**
 * Holds a Gemini answer's state and, while it is being written in the background, checks back every
 * few seconds so the answer shows up on its own if the person stays on the page (bug #21).
 */
export function useAiState<T>(initial: AiState<T> | null, poll: () => Promise<Result<T>>) {
  const [state, setState] = useState<AiState<T> | null>(initial);
  const pollRef = useRef(poll);
  pollRef.current = poll;
  const running = state?.status === 'running';

  useEffect(() => {
    if (!running) return;
    let cancelled = false;
    const timer = setInterval(async () => {
      const result = await pollRef.current().catch(() => null);
      if (!cancelled && result?.ok && result.data.status !== 'running') setState(result.data);
    }, POLL_MS);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [running]);

  return [state, setState] as const;
}
