'use client';

import { ArrowUp, Check, SquarePen } from 'lucide-react';
import { useLayoutEffect, useRef, useState } from 'react';
import { eventReader, type AgentEvent } from '@/lib/agent/events';
import { followQuestion } from '@/lib/agent/scroll';
import type { Panel } from '@/lib/agent/panels';
import type { FeatureKey } from '@/lib/features';
import type { ChatMessage } from '@/server/agent';
import { AiText } from '../AiText';
import { TallyCard, type Shown } from '../AskTally';
import { AgentMenu } from './AgentMenu';
import { AgentPanel } from './Panels';
import { TallyFace, type FaceState } from './TallyFace';
import { ScrollRow } from '../ScrollRow';

/** One message on screen: a saved one, or the answer being written. */
type Bubble = {
  key: string;
  role: 'user' | 'agent';
  text: string;
  steps: { id: number; label: string; done: boolean }[];
  panels: Panel[];
  cards: Shown[];
  saved: ChatMessage['cards'];
  face: FaceState;
  note?: string;
};

const fromSaved = (m: ChatMessage): Bubble => ({
  key: `m${m.id}`,
  role: m.role,
  text: m.text,
  steps: m.steps.map((s, i) => ({ id: i, label: s.label, done: true })),
  panels: m.panels,
  cards: [],
  saved: m.cards,
  face: m.failed ? 'off' : 'idle',
});

const SAVED_CARD: Record<string, string> = { proposed: 'Not confirmed', cancelled: 'Not confirmed', undone: 'Undone', reply: '' };

/**
 * The Tally agent's chat (bug #35): Home when the agent is on. A question goes to /api/agent, which
 * streams back steps, the answer's words and page pieces; the face counts while it works.
 */
export function AgentChat({
  chatId: initialChat,
  messages,
  first,
  suggestions,
  features,
  unread,
}: {
  chatId: number | null;
  messages: ChatMessage[];
  first: string | null;
  suggestions: string[];
  features: FeatureKey[];
  unread: number;
}) {
  const [chatId, setChatId] = useState(initialChat);
  const [bubbles, setBubbles] = useState<Bubble[]>(() => messages.map(fromSaved));
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const list = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const last = bubbles.at(-1);
  const face: FaceState = busy ? 'work' : last?.face === 'speak' ? 'speak' : last?.face === 'off' ? 'off' : text ? 'listen' : 'idle';

  // Bug #36: a saved chat opens at its latest message. A new question follows its answer only until the
  // question reaches the top, then the page holds still there; scrolling by hand stops the following.
  const follow = useRef<string | null>(null);
  useLayoutEffect(() => {
    const el = list.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, []);
  useLayoutEffect(() => {
    const el = list.current;
    const q = follow.current && el?.querySelector<HTMLElement>(`[data-bubble="${follow.current}"]`);
    if (!el || !q) return;
    const { top, reached } = followQuestion(q.offsetTop, el.scrollHeight, el.clientHeight);
    el.scrollTop = top;
    if (reached) follow.current = null;
  }, [bubbles]);

  const patch = (key: string, change: (b: Bubble) => Bubble) => setBubbles((all) => all.map((b) => (b.key === key ? change(b) : b)));

  const apply = (key: string, e: AgentEvent) => {
    switch (e.type) {
      case 'chat':
        // Once the new chat is saved, drop /?chat=new so a reload shows this chat, not an empty one.
        if (window.location.search.includes('chat=new')) window.history.replaceState(null, '', '/');
        return setChatId(e.chatId);
      case 'step':
        return patch(key, (b) => ({ ...b, steps: [...b.steps, { id: e.id, label: e.label, done: false }] }));
      case 'stepDone':
        return patch(key, (b) => ({ ...b, steps: b.steps.map((s) => (s.id === e.id ? { ...s, done: true } : s)) }));
      case 'text':
        return patch(key, (b) => ({ ...b, text: b.text + e.text, face: 'speak' }));
      case 'panel':
        return patch(key, (b) => ({ ...b, panels: [...b.panels, e.panel] }));
      case 'cards':
        return patch(key, (b) => ({ ...b, cards: [...b.cards, ...e.cards.map((card) => ({ card, state: 'open' as const }))] }));
      case 'done':
        // The saved answer, when a repeated sentence was taken out of what streamed.
        return patch(key, (b) => ({ ...b, face: 'speak', note: e.note, ...(e.text !== undefined && { text: e.text }) }));
      case 'error':
        return patch(key, (b) => ({ ...b, face: 'off', text: b.text || e.message }));
    }
  };

  const send = async (question = text) => {
    const q = question.trim();
    if (!q || busy) return;
    setError(null);
    setText('');
    setBusy(true);
    const key = `live${Date.now()}`;
    follow.current = `${key}q`;
    setBubbles((all) => [
      ...all.map((b) => (b.face === 'speak' ? { ...b, face: 'idle' as const } : b)),
      { key: `${key}q`, role: 'user', text: q, steps: [], panels: [], cards: [], saved: [], face: 'idle' },
      { key, role: 'agent', text: '', steps: [], panels: [], cards: [], saved: [], face: 'work' },
    ]);
    try {
      const response = await fetch('/api/agent', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ chatId, text: q }),
      });
      if (!response.ok || !response.body) throw new Error((await response.text().catch(() => '')) || 'Tally couldn’t answer. Try again.');
      const reader = eventReader((e) => apply(key, e));
      const stream = response.body.pipeThrough(new TextDecoderStream()).getReader();
      for (;;) {
        const { done, value } = await stream.read();
        if (done) break;
        reader.push(value);
      }
      reader.end();
    } catch (e) {
      const message = e instanceof Error ? e.message : 'Tally couldn’t answer. Try again.';
      patch(key, (b) => ({ ...b, face: 'off', text: b.text || message }));
      setError(message);
    } finally {
      setBusy(false);
      // The face's slash lands once, then it goes back to breathing.
      setTimeout(() => patch(key, (b) => (b.face === 'speak' ? { ...b, face: 'idle' } : b)), 1400);
    }
  };

  const newChat = () => {
    if (busy) return;
    setChatId(null);
    setBubbles([]);
    setError(null);
    input.current?.focus();
  };

  return (
    <div className="flex h-dvh flex-col bg-bg">
      <header className="border-b border-line bg-surface/90 pt-[env(safe-area-inset-top)] backdrop-blur">
        <div className="mx-auto flex max-w-3xl items-center gap-3 px-4 py-2">
          <TallyFace state={face} size={36} />
          <div className="min-w-0 flex-1">
            <h1 className="font-semibold leading-tight">Tally</h1>
            <p className="truncate text-xs text-muted" aria-live="polite">
              {busy ? 'Working on it…' : 'Your money, in a chat'}
            </p>
          </div>
          <button
            type="button"
            onClick={newChat}
            disabled={busy || bubbles.length === 0}
            aria-label="New chat"
            title="New chat"
            className="grid size-11 place-items-center rounded-xl bg-surface-2 text-ink transition hover:bg-line disabled:opacity-40"
          >
            <SquarePen className="size-5" aria-hidden />
          </button>
          <AgentMenu features={features} unread={unread} />
        </div>
      </header>

      <div
        ref={list}
        onWheel={() => (follow.current = null)}
        onTouchMove={() => (follow.current = null)}
        className="relative flex-1 overflow-y-auto"
        aria-live="polite"
        aria-busy={busy}
      >
        <div className="mx-auto flex min-h-full max-w-3xl flex-col gap-4 px-4 py-5">
          {bubbles.length === 0 && (
            <div className="m-auto flex flex-col items-center py-8 text-center">
              <TallyFace state={text ? 'listen' : 'idle'} size={104} decorative />
              <h2 className="mt-4 text-xl font-semibold">{first ? `Hi ${first}, what would you like to know?` : 'What would you like to know?'}</h2>
              <p className="mt-1 max-w-sm text-sm text-muted">Ask about your spending, investments, bills or accounts. I can also add or change things; you confirm first.</p>
            </div>
          )}
          {bubbles.map((b) =>
            b.role === 'user' ? (
              <p key={b.key} data-bubble={b.key} className="agent-in ml-auto max-w-[85%] whitespace-pre-wrap break-words rounded-2xl rounded-br-md bg-accent px-4 py-2.5 text-[15px] text-accent-ink">
                {b.text}
              </p>
            ) : (
              <div key={b.key} className="flex gap-3">
                <TallyFace state={b.face} size={32} decorative className="mt-0.5" />
                <div className="min-w-0 flex-1">
                  {b.steps.length > 0 && (
                    <ul className="mb-2 space-y-1 text-[13px]">
                      {b.steps.map((s) => (
                        <li key={s.id} className={`agent-in flex items-center gap-2 ${s.done ? 'text-ink' : 'text-muted'}`}>
                          {s.done ? (
                            <Check className="size-3.5 shrink-0 text-accent" aria-hidden />
                          ) : (
                            <span className="size-3.5 shrink-0 animate-spin rounded-full border-2 border-accent border-r-transparent motion-reduce:animate-none" aria-hidden />
                          )}
                          {s.label}
                        </li>
                      ))}
                    </ul>
                  )}
                  {b.text ? (
                    <AiText text={b.text} plain className={`text-[15px] ${b.face === 'off' ? 'text-neg' : ''}`} />
                  ) : (
                    b.face === 'work' && b.steps.length === 0 && <p className="text-sm text-muted">Thinking…</p>
                  )}
                  {b.panels.map((p, i) => (
                    <AgentPanel key={`${p.type}${i}`} panel={p} />
                  ))}
                  {b.cards.length > 0 && (
                    <div className="mt-3 space-y-3">
                      {b.cards.map((shown) => (
                        <TallyCard
                          key={shown.card.requestId}
                          shown={shown}
                          onChange={(next) => patch(b.key, (x) => ({ ...x, cards: x.cards.map((c) => (c.card.requestId === shown.card.requestId ? { ...c, ...next } : c)) }))}
                        />
                      ))}
                    </div>
                  )}
                  {b.saved.filter((c) => c.status !== 'reply').map((c) => (
                    <p key={c.requestId} className="mt-2 rounded-xl bg-surface-2 px-3 py-2 text-sm">
                      {c.status === 'confirmed' ? `✓ ${c.result ?? 'Done'}` : SAVED_CARD[c.status] ?? c.status}
                    </p>
                  ))}
                  {b.note && <p className="mt-2 text-xs text-muted">{b.note}</p>}
                </div>
              </div>
            ),
          )}
        </div>
      </div>

      <div className="border-t border-line bg-surface">
        <div className="mx-auto max-w-3xl">
          {!busy && (
            <ScrollRow label="Suggested questions" className="flex gap-2 px-4 pt-3">
              {suggestions.map((s) => (
                <button
                  key={s}
                  type="button"
                  onClick={() => void send(s)}
                  className="min-h-9 shrink-0 rounded-full border border-line bg-surface px-3 py-1.5 text-[13px] transition hover:border-accent"
                >
                  {s}
                </button>
              ))}
            </ScrollRow>
          )}
          <form
            className="flex items-end gap-2 px-4 pb-2 pt-3"
            onSubmit={(e) => {
              e.preventDefault();
              void send();
            }}
          >
            <textarea
              ref={input}
              value={text}
              onChange={(e) => setText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  void send();
                }
              }}
              rows={1}
              maxLength={500}
              enterKeyHint="send"
              placeholder="Ask about your money…"
              aria-label="Ask Tally"
              className="max-h-32 min-h-11 flex-1 resize-none rounded-2xl border border-line bg-surface-2 px-4 py-2.5 text-base outline-none focus:border-accent"
            />
            <button
              disabled={busy || !text.trim()}
              aria-label="Send"
              className="grid size-11 shrink-0 place-items-center rounded-2xl bg-accent text-accent-ink transition hover:opacity-90 disabled:opacity-40"
            >
              <ArrowUp className="size-5" aria-hidden />
            </button>
          </form>
          {error && (
            <p className="px-4 pb-2 text-sm text-neg" role="alert">
              {error}
            </p>
          )}
          <p className="px-4 pb-[max(0.5rem,env(safe-area-inset-bottom))] text-center text-[11px] text-muted">Tally reads your data to answer. It isn’t a licensed financial advisor.</p>
        </div>
      </div>
    </div>
  );
}
