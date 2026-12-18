'use client';

import { offline } from '@/lib/friendly-error';
import { Bug, Check, Copy, ImagePlus, MessageSquare, Pencil, Trash2, X } from 'lucide-react';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect, useRef, useState, useTransition } from 'react';
import { changeBugStatus, commentOnBug, editBugReport, removeBugComment, removeBugReport, reportBug } from '@/app/actions';
import type { BugStatus } from '@/db/schema';
import { BUG_IMAGE_TARGET_BYTES, BUG_STATUS_LABELS, bugFixCommand, MAX_BUG_IMAGES, type BugCommandInput } from '@/lib/bugs';
import { useAction, useConfirm, useToast } from './Feedback';
import { buttonClass } from './ui';

const field = 'w-full rounded-xl border border-line bg-surface-2 px-3 py-2.5 text-base outline-none focus:border-accent sm:text-sm';

type Shot = { key: string; data: string; type: 'image/jpeg'; preview: string; bytes: number };
/** Gives each newly picked image a stable React key, so removing one doesn't reuse another's element. */
let shotCount = 0;
/** A screenshot already saved with a report being edited. */
type SavedShot = { saved: true; id: number; preview: string };

export type EditableBug = {
  id: number;
  description: string;
  imageIds: number[];
  status: BugStatus;
};

/** Edit, for the person who reported it. */
export function EditBugButton({ bug }: { bug: EditableBug }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" className={buttonClass.ghost} onClick={() => setOpen(true)} aria-label={`Edit bug #${bug.id}`}>
        <Pencil className="size-4" aria-hidden /> Edit
      </button>
      {open && <ReportBugDialog bug={bug} onClose={() => setOpen(false)} />}
    </>
  );
}

/** Shrinks a photo or screenshot to at most 1600px on the long side, small enough for several in one report. */
async function shrink(file: File): Promise<Shot> {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const scale = Math.min(1, 1600 / Math.max(img.naturalWidth, img.naturalHeight));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('This browser cannot read the image');
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    for (const quality of [0.85, 0.7, 0.55, 0.4, 0.25]) {
      const preview = canvas.toDataURL('image/jpeg', quality);
      const data = preview.slice(preview.indexOf(',') + 1);
      const bytes = Math.floor((data.length * 3) / 4);
      if (bytes <= BUG_IMAGE_TARGET_BYTES) return { key: `new-${++shotCount}`, data, type: 'image/jpeg', preview, bytes };
    }
    throw new Error('That image is too large, even after shrinking');
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** "Report a bug": opens the dialog. `compact` is the icon-only version for the phone's header. */
export function ReportBugButton({ compact = false }: { compact?: boolean }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      {compact ? (
        <button type="button" aria-label="Report a bug" onClick={() => setOpen(true)} className="rounded-lg p-2 text-muted hover:text-ink">
          <Bug className="size-5" />
        </button>
      ) : (
        <button
          type="button"
          onClick={() => setOpen(true)}
          className="flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium text-muted transition hover:bg-surface-2 hover:text-ink"
        >
          <Bug className="size-5" aria-hidden />
          Report a bug
        </button>
      )}
      {open && <ReportBugDialog onClose={() => setOpen(false)} />}
    </>
  );
}

function ReportBugDialog({ bug, onClose }: { bug?: EditableBug; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const router = useRouter();
  const path = usePathname();
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [description, setDescription] = useState(bug?.description ?? '');
  const [shots, setShots] = useState<(Shot | SavedShot)[]>(
    bug?.imageIds.map((id) => ({ saved: true, id, preview: `/api/bug-reports/${bug.id}/images/${id}` })) ?? [],
  );
  const title = bug ? `Edit bug #${bug.id}` : 'Report a bug';
  const [reading, setReading] = useState(false);
  const [sent, setSent] = useState<number | null>(null);
  const textRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    const dialog = ref.current;
    if (dialog && !dialog.open) dialog.showModal();
    textRef.current?.focus();
  }, []);

  const pick = async (files: FileList | null) => {
    if (reading) return;
    const chosen = Array.from(files ?? []);
    if (!chosen.length) return;
    setError(null);
    setReading(true);
    try {
      const room = MAX_BUG_IMAGES - shots.length;
      if (chosen.length > room) setError(`At most ${MAX_BUG_IMAGES} screenshots can be attached`);
      for (const file of chosen.slice(0, Math.max(0, room))) {
        try {
          const shot = await shrink(file);
          setShots((prev) => (prev.length >= MAX_BUG_IMAGES ? prev : [...prev, shot]));
        } catch (e) {
          setError(e instanceof Error ? e.message : 'That image could not be read');
        }
      }
    } finally {
      setReading(false);
      if (fileRef.current) fileRef.current.value = '';
    }
  };

  const save = () =>
    start(async () => {
      setError(null);
      if (!description.trim()) return setError('Describe what went wrong');
      const images = shots.map((shot) => ('saved' in shot ? { id: shot.id } : { data: shot.data, type: shot.type }));
      const newImages = shots.filter((shot): shot is Shot => !('saved' in shot)).map((shot) => ({ data: shot.data, type: shot.type }));
      if (bug) {
        const result = await editBugReport(bug.id, { description, images }).catch(offline);
        if (!result.ok) return setError(result.error);
        router.refresh();
        return onClose();
      }
      const page = `${path}${window.location.search}`.slice(0, 500);
      const result = await reportBug({ description, page, images: newImages }).catch(offline);
      if (!result.ok) return setError(result.error);
      setSent(result.data);
      router.refresh();
    });

  return (
    <dialog
      ref={ref}
      onClose={onClose}
      onClick={(e) => e.target === ref.current && onClose()}
      aria-label={title}
      className="sheet m-0 mt-auto max-h-[92dvh] w-full max-w-none overflow-hidden rounded-t-3xl bg-surface p-0 text-ink sm:m-auto sm:max-w-lg sm:rounded-3xl"
    >
      <form
        className="flex max-h-[92dvh] flex-col"
        onSubmit={(e) => {
          e.preventDefault();
          if (sent) onClose();
          else save();
        }}
      >
        <div className="flex items-center justify-between border-b border-line p-5">
          <h2 className="text-lg font-semibold">{title}</h2>
          <button type="button" onClick={onClose} aria-label="Close" className="-mr-2 rounded-lg p-2 text-muted hover:bg-surface-2">
            <X className="size-5" />
          </button>
        </div>
        {sent ? (
          <div className="flex-1 space-y-2 overflow-y-auto p-5">
            <p className="font-medium">Thanks, bug #{sent} is reported.</p>
            <p className="text-sm text-muted">
              It&apos;s on the{' '}
              <a href="/bugs" className="font-medium text-accent">
                Bug reports
              </a>{' '}
              page, marked New.
            </p>
          </div>
        ) : (
          <div className="flex-1 space-y-4 overflow-y-auto p-5">
            <label className="block">
              <span className="mb-1 block text-sm font-medium">What went wrong?</span>
              <textarea
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                rows={5}
                maxLength={5000}
                ref={textRef}
                placeholder="What you did, what you expected, and what happened instead."
                className={field}
              />
              <span className="mt-1 block text-xs text-muted">
                {bug ? 'Once it is marked Fixed it can no longer be edited, only commented on.' : `Tally notes the page you're on (${path}).`}
              </span>
            </label>
            <div>
              <span className="mb-1 block text-sm font-medium">Screenshots (optional, up to {MAX_BUG_IMAGES})</span>
              <input ref={fileRef} type="file" accept="image/*" multiple disabled={reading} className="sr-only" id="bug-image" onChange={(e) => pick(e.target.files)} />
              {shots.length > 0 && (
                <div className="mb-2 flex flex-wrap gap-3">
                  {shots.map((shot, index) => (
                    <div key={'saved' in shot ? `saved-${shot.id}` : shot.key} className="flex flex-col items-center gap-1">
                      <img
                        src={shot.preview}
                        alt={`Screenshot ${index + 1}${'saved' in shot ? ' (saved)' : ''}`}
                        className="size-24 rounded-xl border border-line object-cover"
                      />
                      <button
                        type="button"
                        className={`${buttonClass.ghost} px-2 py-1 text-xs`}
                        aria-label={`Remove screenshot ${index + 1}`}
                        onClick={() => setShots((prev) => prev.filter((_, n) => n !== index))}
                      >
                        <X className="size-3.5" aria-hidden /> Remove
                      </button>
                    </div>
                  ))}
                </div>
              )}
              {shots.length < MAX_BUG_IMAGES && (
                <label htmlFor="bug-image" aria-disabled={reading} className={`${buttonClass.secondary} cursor-pointer ${reading ? 'opacity-60' : ''}`}>
                  <ImagePlus className="size-4" aria-hidden /> {reading ? 'Reading…' : shots.length ? 'Add another screenshot or photo' : 'Add a screenshot or photo'}
                </label>
              )}
            </div>
            {error && (
              <p className="text-sm text-neg" role="alert">
                {error}
              </p>
            )}
          </div>
        )}
        <div className="pb-safe-pad flex justify-end gap-2 border-t border-line p-4">
          <button className={buttonClass.primary} disabled={pending || reading}>
            {sent ? 'Done' : bug ? (pending ? 'Saving…' : 'Save') : pending ? 'Sending…' : 'Send report'}
          </button>
        </div>
      </form>
    </dialog>
  );
}

/** New / WIP / Fixed. */
export function BugStatusControl({ id, status }: { id: number; status: BugStatus }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [value, setValue] = useState(status);
  const toast = useToast();
  return (
    <div role="radiogroup" aria-label={`Status of bug #${id}`} className="inline-flex rounded-xl border border-line bg-surface-2 p-0.5">
      {(Object.keys(BUG_STATUS_LABELS) as BugStatus[]).map((s) => (
        <button
          key={s}
          type="button"
          role="radio"
          aria-checked={value === s}
          disabled={pending}
          onClick={() =>
            start(async () => {
              const before = value;
              setValue(s);
              const result = await changeBugStatus(id, s).catch(offline);
              if (!result.ok) {
                setValue(before);
                toast.error(result.error);
              }
              router.refresh();
            })
          }
          className="rounded-lg px-3 py-1 text-xs font-semibold text-muted transition aria-checked:bg-surface aria-checked:text-ink aria-checked:shadow-sm disabled:opacity-60"
        >
          {BUG_STATUS_LABELS[s]}
        </button>
      ))}
    </div>
  );
}

/** Copies a prompt for a coding agent; shows it in a box to copy by hand if the clipboard is blocked. */
export function CopyFixCommand({ bug }: { bug: Omit<BugCommandInput, 'origin'> }) {
  const [copied, setCopied] = useState(false);
  const [manual, setManual] = useState<string | null>(null);
  const copy = async () => {
    const text = bugFixCommand({ ...bug, origin: window.location.origin });
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setManual(null);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setManual(text);
    }
  };
  return (
    <div className={manual ? 'order-last w-full' : ''}>
      <button type="button" className={buttonClass.secondary} onClick={copy}>
        {copied ? <Check className="size-4 text-pos" aria-hidden /> : <Copy className="size-4" aria-hidden />}
        {copied ? 'Copied' : 'Copy fix command'}
      </button>
      {manual && (
        <div className="mt-2 w-full">
          <p className="mb-1 text-xs text-muted">Copying is blocked here. Select the text and copy it:</p>
          <textarea readOnly value={manual} rows={8} onFocus={(e) => e.currentTarget.select()} autoFocus className={`${field} font-mono text-xs`} />
        </div>
      )}
    </div>
  );
}

export function DeleteBugButton({ id }: { id: number }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const confirm = useConfirm();
  const act = useAction();
  const remove = async () => {
    const ok = await confirm({
      title: `Delete bug #${id}?`,
      body: "Its screenshots and comments go too. This can't be undone.",
      confirmLabel: 'Delete',
      danger: true,
    });
    if (!ok) return;
    start(async () => {
      const done = await act(() => removeBugReport(id), { success: `Bug #${id} deleted` });
      if (done.ok) router.refresh();
    });
  };
  return (
    <button
      type="button"
      aria-label={`Delete bug #${id}`}
      title={`Delete bug #${id}`}
      disabled={pending}
      className={`${buttonClass.ghost} min-h-11 min-w-11`}
      onClick={remove}
    >
      <Trash2 className="size-4" aria-hidden />
    </button>
  );
}

export type BugCommentView = { id: number; author: string; mine: boolean; body: string; createdAt: string; when: string };

/** The comments on one report and a box to add one. */
export function BugComments({ bugId, fixed, comments }: { bugId: number; fixed: boolean; comments: BugCommentView[] }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [open, setOpen] = useState(false);
  const [body, setBody] = useState('');
  const [error, setError] = useState<string | null>(null);
  const confirm = useConfirm();
  const act = useAction();

  const add = () =>
    start(async () => {
      setError(null);
      if (!body.trim()) return setError('Write a comment first');
      const result = await commentOnBug(bugId, body).catch(offline);
      if (!result.ok) return setError(result.error);
      setBody('');
      setOpen(false);
      router.refresh();
    });

  const remove = async (id: number) => {
    if (!(await confirm({ title: 'Delete this comment?', confirmLabel: 'Delete', danger: true }))) return;
    start(async () => {
      // A toast, not the form's error line: that line only shows while the comment box is open.
      const done = await act(() => removeBugComment(id), { success: 'Comment deleted' });
      if (done.ok) router.refresh();
    });
  };

  return (
    <div className="mt-3 space-y-2">
      {comments.length > 0 && (
        <ul className="space-y-2" aria-label={`Comments on bug #${bugId}`}>
          {comments.map((c) => (
            <li key={c.id} className="rounded-xl bg-surface-2 px-3 py-2 text-sm">
              <div className="mb-0.5 flex items-center gap-2 text-xs text-muted">
                <span className="font-medium text-ink">{c.author}</span>
                <time dateTime={c.createdAt}>{c.when}</time>
                {c.mine && (
                  <button
                    type="button"
                    className="-my-3 -mr-2 ml-auto inline-flex size-11 items-center justify-center rounded-lg hover:text-neg disabled:opacity-50"
                    aria-label="Delete comment"
                    title="Delete comment"
                    disabled={pending}
                    onClick={() => remove(c.id)}
                  >
                    <Trash2 className="size-3.5" aria-hidden />
                  </button>
                )}
              </div>
              <p className="whitespace-pre-wrap break-words">{c.body}</p>
            </li>
          ))}
        </ul>
      )}
      {open ? (
        <form
          className="space-y-2"
          onSubmit={(e) => {
            e.preventDefault();
            add();
          }}
        >
          <textarea
            value={body}
            onChange={(e) => setBody(e.target.value)}
            rows={3}
            maxLength={5000}
            autoFocus
            aria-label={`Comment on bug #${bugId}`}
            placeholder={fixed ? 'How it was fixed, or anything else about it.' : 'Anything to add: more detail, what you tried, a workaround.'}
            className={field}
          />
          {error && (
            <p className="text-sm text-neg" role="alert">
              {error}
            </p>
          )}
          <div className="flex justify-end gap-2">
            <button type="button" className={buttonClass.ghost} onClick={() => setOpen(false)}>
              Cancel
            </button>
            <button className={buttonClass.primary} disabled={pending}>
              {pending ? 'Adding…' : 'Add comment'}
            </button>
          </div>
        </form>
      ) : (
        <button type="button" className={buttonClass.ghost} onClick={() => setOpen(true)}>
          <MessageSquare className="size-4" aria-hidden /> {fixed ? 'Comment on the fix' : 'Add a comment'}
        </button>
      )}
    </div>
  );
}
