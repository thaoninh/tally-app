'use client';

import { Check, Clock, Copy, ExternalLink, Hourglass, Rocket } from 'lucide-react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import { buttonClass } from '@/components/ui';
import { useAction } from '@/components/Feedback';
import { markSetupStep, saveGeminiKey, saveGoogleSignIn, savePlaidKeysAction } from '@/app/setup-actions';
import { isExternal, type Checklist, type StepKey, type StepLink, type StepStatus } from '@/lib/getting-started';

/** Shown above every page of an installer copy until its setup steps are done (bug #34). */
export function SetupBanner({ text }: { text: string }) {
  if (usePathname() === '/getting-started') return null;
  return (
    <Link
      href="/getting-started"
      className="mb-4 flex min-h-11 items-center gap-2 rounded-xl bg-accent-soft px-4 py-2 text-sm font-medium text-accent"
    >
      <Rocket className="size-4 shrink-0" aria-hidden />
      <span className="min-w-0 flex-1">Finish setting up: {text}</span>
      <span aria-hidden>→</span>
    </Link>
  );
}

const field =
  'w-full rounded-xl border border-line bg-surface-2 px-3 py-2.5 font-mono text-base outline-none focus:border-accent sm:text-sm';

/** A link that leaves the app opens in a new tab, so this checklist stays open. */
function StepLinkButton({ link }: { link: StepLink }) {
  const external = isExternal(link.href);
  return external ? (
    <a href={link.href} target="_blank" rel="noopener noreferrer" className={`${buttonClass.secondary} min-h-11`}>
      {link.label}
      <ExternalLink className="size-4" aria-hidden />
    </a>
  ) : (
    <Link href={link.href} className={`${buttonClass.secondary} min-h-11`}>
      {link.label}
    </Link>
  );
}

function CopyBox({ label, value }: { label: string; value: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="mt-3">
      <div className="text-xs font-medium text-muted">{label}</div>
      <div className="mt-1 flex gap-2">
        <input readOnly value={value} className={field} onFocus={(e) => e.currentTarget.select()} aria-label={label} />
        <button
          type="button"
          className={`${buttonClass.secondary} min-h-11 shrink-0`}
          onClick={() => navigator.clipboard?.writeText(value).then(() => setCopied(true), () => setCopied(false))}
        >
          {copied ? <Check className="size-4" aria-hidden /> : <Copy className="size-4" aria-hidden />}
          {copied ? 'Copied' : 'Copy'}
        </button>
      </div>
    </div>
  );
}

const STATUS: Record<StepStatus, { label: string; className: string; Icon: typeof Check }> = {
  done: { label: 'Done', className: 'bg-pos/15 text-pos', Icon: Check },
  waiting: { label: 'Waiting', className: 'bg-warn-soft text-warn', Icon: Hourglass },
  todo: { label: 'To do', className: 'bg-surface-2 text-muted', Icon: Clock },
};

function KeyForm({
  fields,
  submit,
  button,
}: {
  fields: { label: string; placeholder: string; secret?: boolean }[];
  submit: (values: string[]) => Promise<{ ok: true; data?: unknown } | { ok: false; error: string }>;
  button: string;
}) {
  const router = useRouter();
  const [values, setValues] = useState(fields.map(() => ''));
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, start] = useTransition();
  return (
    <form
      className="mt-3 space-y-2"
      onSubmit={(e) => {
        e.preventDefault();
        setMessage(null);
        start(async () => {
          const result = await submit(values);
          if (!result.ok) return setMessage({ ok: false, text: result.error });
          setMessage({ ok: true, text: 'Saved.' });
          setValues(fields.map(() => ''));
          router.refresh();
        });
      }}
    >
      {fields.map((f, i) => (
        <input
          key={f.label}
          aria-label={f.label}
          placeholder={f.placeholder}
          type={f.secret ? 'password' : 'text'}
          autoComplete="off"
          spellCheck={false}
          required
          value={values[i]}
          onChange={(e) => setValues(values.map((v, j) => (j === i ? e.target.value : v)))}
          className={field}
        />
      ))}
      <button className={`${buttonClass.primary} min-h-11`} disabled={pending}>
        {pending ? 'Checking…' : button}
      </button>
      {message && (
        <p className={`text-sm ${message.ok ? 'text-pos' : 'text-neg'}`} role={message.ok ? 'status' : 'alert'}>
          {message.text}
        </p>
      )}
    </form>
  );
}

function DoneButton({ step, status }: { step: StepKey; status: StepStatus }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const act = useAction();
  const done = status === 'done';
  return (
    <button
      type="button"
      className={`${done ? buttonClass.ghost : buttonClass.primary} min-h-11`}
      disabled={pending}
      onClick={() =>
        start(async () => {
          const result = await act(() => markSetupStep(step, !done));
          if (result.ok) router.refresh();
        })
      }
    >
      {done ? 'Mark not done' : 'Done'}
    </button>
  );
}

export function GettingStartedList({
  list,
  plaidRedirectUri,
  googleRedirectUri,
  appAddress,
  plaidEnv,
}: {
  list: Checklist;
  plaidRedirectUri: string;
  googleRedirectUri: string;
  appAddress: string;
  plaidEnv: 'none' | 'sandbox' | 'production';
}) {
  return (
    <ol className="space-y-3">
      {list.steps.map((step, index) => {
        const s = STATUS[step.status];
        return (
          <li key={step.key} id={step.key} className="card scroll-mt-20 p-4 sm:p-5">
            <details open={step.status !== 'done'}>
              <summary className="flex cursor-pointer list-none items-start gap-3 [&::-webkit-details-marker]:hidden">
                <span
                  className={`grid size-8 shrink-0 place-items-center rounded-full text-sm font-bold ${step.status === 'done' ? 'bg-pos text-white' : 'bg-surface-2 text-ink'}`}
                  aria-hidden
                >
                  {step.status === 'done' ? <Check className="size-4" /> : index + 1}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block font-semibold">{step.title}</span>
                  <span className="mt-1 flex flex-wrap items-center gap-2 text-xs text-muted">
                    <span className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 font-medium ${s.className}`}>
                      <s.Icon className="size-3" aria-hidden />
                      {s.label}
                    </span>
                    <span>about {step.minutes} min</span>
                    {step.optional && <span>· optional</span>}
                  </span>
                </span>
              </summary>
              <div className="mt-3 pl-11">
                <p className="text-sm text-muted">{step.what}</p>
                {step.key === 'plaid-keys' && plaidEnv === 'sandbox' && (
                  <p className="mt-2 rounded-lg bg-warn-soft px-3 py-2 text-sm text-warn">
                    These are Plaid’s test keys: only Plaid’s pretend banks connect. When Plaid emails you that Production is
                    approved, paste the Production secret here.
                  </p>
                )}
                {step.key === 'plaid-redirect' && <CopyBox label="Your app’s return address" value={plaidRedirectUri} />}
                {step.key === 'phone' && <CopyBox label="Your app’s address" value={appAddress} />}
                {step.key === 'google' && (
                  <>
                    <ol className="mt-2 list-decimal space-y-1 pl-5 text-sm text-muted">
                      <li>Make a new project (any name).</li>
                      <li>Branding: your app’s name and your email. Save.</li>
                      <li>Audience: choose External, add your household’s emails as test users, or tap Publish app.</li>
                      <li>Create OAuth client: type Web application; under Authorized redirect URIs add the address below.</li>
                      <li>Copy the Client ID and Client secret it shows into the boxes below.</li>
                    </ol>
                    <CopyBox label="Authorized redirect URI" value={googleRedirectUri} />
                  </>
                )}
                {step.links.length > 0 && (
                  <div className="mt-3 flex flex-wrap gap-2">
                    {step.links.map((link) => (
                      <StepLinkButton key={link.href} link={link} />
                    ))}
                  </div>
                )}
                {step.key === 'plaid-keys' && (
                  <KeyForm
                    fields={[
                      { label: 'Plaid client_id', placeholder: 'client_id (24 characters)' },
                      { label: 'Plaid secret', placeholder: 'Production secret (30 characters)', secret: true },
                    ]}
                    button="Check and save"
                    submit={([id, secret]) => savePlaidKeysAction(id ?? '', secret ?? '')}
                  />
                )}
                {step.key === 'gemini' && step.status !== 'done' && (
                  <KeyForm fields={[{ label: 'Gemini API key', placeholder: 'AIza…', secret: true }]} button="Save" submit={([k]) => saveGeminiKey(k ?? '')} />
                )}
                {step.key === 'google' && step.status !== 'done' && (
                  <KeyForm
                    fields={[
                      { label: 'Google Client ID', placeholder: '….apps.googleusercontent.com' },
                      { label: 'Google Client secret', placeholder: 'GOCSPX-…', secret: true },
                    ]}
                    button="Save"
                    submit={([id, secret]) => saveGoogleSignIn(id ?? '', secret ?? '')}
                  />
                )}
                {!step.auto && (
                  <div className="mt-3">
                    <DoneButton step={step.key} status={step.status} />
                  </div>
                )}
                {step.auto && step.optional && step.status !== 'done' && (
                  <div className="mt-3">
                    <DoneButton step={step.key} status={step.status} />
                    <span className="ml-2 text-xs text-muted">Done marks it skipped.</span>
                  </div>
                )}
              </div>
            </details>
          </li>
        );
      })}
    </ol>
  );
}

