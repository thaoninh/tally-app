'use client';

import { offline } from '@/lib/friendly-error';
import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import { buttonClass } from '@/components/ui';
import { saveAppIdentity, saveHousehold } from '@/app/setup-actions';
import { HueSlider } from '@/components/HueSlider';
import { firstThatFits, ICON_COLORS, iconColor, tallySvg, type IconStyle } from '@/lib/app-icon';
import { hexToHue, huePalette } from '@/lib/hue';

const field =
  'w-full rounded-xl border border-line bg-surface-2 px-3 py-2.5 text-base outline-none focus:border-accent sm:text-sm';

function useSave() {
  const router = useRouter();
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, start] = useTransition();
  const run = (work: () => Promise<{ ok: true } | { ok: false; error: string }>, done = 'Saved.') =>
    start(async () => {
      setMessage(null);
      const result = await work();
      setMessage(result.ok ? { ok: true, text: done } : { ok: false, text: result.error });
      if (result.ok) router.refresh();
    });
  const note = message && (
    <p className={`text-sm ${message.ok ? 'text-pos' : 'text-neg'}`} role={message.ok ? 'status' : 'alert'}>
      {message.text}
    </p>
  );
  return { run, pending, note };
}

/**
 * Settings → Household: who may sign in. `fixed` is the list set in Vercel (ALLOWED_EMAILS), which
 * this page can't change; `editable` are the people the page manages (added on top of Vercel's list,
 * or the whole list on an installer copy).
 */
export function HouseholdSettings({ me, fixed, editable }: { me: string; fixed: string[] | null; editable: string[] }) {
  const [text, setText] = useState(editable.filter((e) => e !== me).join('\n'));
  const { run, pending, note } = useSave();
  const fixedOthers = (fixed ?? []).filter((e) => e !== me);
  return (
    <form
      className="space-y-3"
      onSubmit={(e) => {
        e.preventDefault();
        run(() => saveHousehold(text), 'Saved. They can now create their account on the sign-in page.');
      }}
    >
      <p className="text-sm text-muted">
        Only these emails can sign in. Each person opens the app, taps “First time? Create your account” and picks their own
        password (or uses Google, if you set it up). Everyone sees the same money; settings are each person’s own.
      </p>
      <div className="text-sm">
        <span className="font-medium">You:</span> {me}
      </div>
      {fixedOthers.length > 0 && (
        <div className="text-sm">
          <span className="font-medium">Set in Vercel:</span> {fixedOthers.join(', ')}
          <p className="text-xs text-muted">Always allowed. Change these in Vercel (ALLOWED_EMAILS).</p>
        </div>
      )}
      <label className="block text-sm font-medium" htmlFor="household-emails">
        {fixed ? 'Also allow (one per line)' : 'Others (one per line)'}
      </label>
      <textarea id="household-emails" rows={3} value={text} onChange={(e) => setText(e.target.value)} className={field} placeholder={fixed ? 'someone@example.com' : 'partner@example.com'} />
      <button className={`${buttonClass.primary} min-h-11`} disabled={pending}>{pending ? 'Saving…' : 'Save household'}</button>
      {note}
    </form>
  );
}

/**
 * Shrinks a picked picture in the browser (center-cropped to a square) to a data: URL short enough to
 * save: a 512×512 PNG when it fits, else ever smaller JPEGs (photos rarely fit as PNG). Null when even
 * the smallest is too big.
 */
async function iconPicture(file: File): Promise<string | null> {
  const bitmap = await createImageBitmap(file);
  const side = Math.min(bitmap.width, bitmap.height);
  return firstThatFits((t) => {
    const canvas = document.createElement('canvas');
    canvas.width = t.size;
    canvas.height = t.size;
    const context = canvas.getContext('2d')!;
    // JPEG has no see-through parts: put the picture on white rather than black.
    if (t.type === 'image/jpeg') {
      context.fillStyle = '#ffffff';
      context.fillRect(0, 0, t.size, t.size);
    }
    context.drawImage(bitmap, (bitmap.width - side) / 2, (bitmap.height - side) / 2, side, side, 0, 0, t.size, t.size);
    return canvas.toDataURL(t.type, 'quality' in t ? t.quality : undefined);
  });
}

/** Settings → Name and icon on an installer copy (bug #34). */
export function IdentitySettings({
  name: savedName,
  style: savedStyle,
  color: savedColor,
  hasImage,
}: {
  name: string;
  style: IconStyle;
  color: string;
  hasImage: boolean;
}) {
  const [name, setName] = useState(savedName);
  const [style, setStyle] = useState<IconStyle>(savedStyle);
  const [color, setColor] = useState(savedColor);
  const [image, setImage] = useState<string | null>(null);
  const [pictureError, setPictureError] = useState<string | null>(null);
  const [reading, setReading] = useState(false);
  const [version, setVersion] = useState(0);
  const { run, pending, note } = useSave();
  const hex = iconColor(color);
  const sliderPicked = !ICON_COLORS.some((c) => c.key === color);
  const [hue, setHue] = useState(() => hexToHue(hex));
  const letter = (name.match(/[\p{L}\p{N}]/u)?.[0] ?? 'T').toUpperCase();

  return (
    <form
      className="space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        run(async () => {
          const result = await saveAppIdentity({ name, style, color, image }).catch(offline);
          if (result.ok) setVersion((v) => v + 1);
          return result;
        }, 'Saved. Phones that already have the app on their home screen keep the old icon until it’s added again.');
      }}
    >
      <div>
        <label className="block text-sm font-medium" htmlFor="identity-name">App name</label>
        <input id="identity-name" maxLength={30} value={name} onChange={(e) => setName(e.target.value)} className={field} />
      </div>
      <fieldset>
        <legend className="text-sm font-medium">Icon</legend>
        <div className="mt-2 grid grid-cols-3 gap-2">
          {(['marks', 'letter', 'image'] as const).map((s) => (
            <label
              key={s}
              className="flex min-h-11 cursor-pointer items-center justify-center rounded-xl border border-line bg-surface px-3 py-2 text-sm font-medium has-[:checked]:border-ink has-[:checked]:ring-1 has-[:checked]:ring-ink"
            >
              <input type="radio" name="icon-style" className="sr-only" checked={style === s} onChange={() => setStyle(s)} />
              {s === 'marks' ? 'Tally marks' : s === 'letter' ? `Letter ${letter}` : 'My picture'}
            </label>
          ))}
        </div>
      </fieldset>
      {style === 'image' && (
        <div>
          <input
            type="file"
            accept="image/png,image/jpeg,image/webp"
            aria-label="Pick a picture"
            className="block w-full text-sm"
            onChange={async (e) => {
              const file = e.target.files?.[0];
              if (!file) return;
              setPictureError(null);
              setReading(true);
              try {
                const picture = await iconPicture(file);
                if (picture) setImage(picture);
                else setPictureError('That picture is too big even after shrinking it. Try a smaller one, or a screenshot of it.');
              } catch {
                setPictureError('That picture couldn’t be read. Try a PNG or JPEG.');
              } finally {
                setReading(false);
              }
            }}
          />
          {reading && <p className="mt-1 text-xs text-muted">Shrinking the picture…</p>}
          {pictureError && (
            <p className="mt-1 text-sm text-neg" role="alert">
              {pictureError}
            </p>
          )}
          {!image && !hasImage && <p className="mt-1 text-xs text-muted">Pick a square-ish picture; it’s cropped to the middle.</p>}
        </div>
      )}
      <fieldset>
        <legend className="text-sm font-medium">Color</legend>
        <div className="mt-2 flex flex-wrap gap-2">
          {ICON_COLORS.map((c) => (
            <label key={c.key} className="cursor-pointer" title={c.label}>
              <input type="radio" name="icon-color" className="peer sr-only" checked={color === c.key} onChange={() => setColor(c.key)} />
              <span
                className="block size-11 rounded-xl ring-offset-2 peer-checked:ring-2 peer-checked:ring-ink peer-focus-visible:ring-2"
                style={{ background: c.hex }}
                aria-label={c.label}
              />
            </label>
          ))}
        </div>
        <p className="mt-3 mb-1.5 text-xs text-muted">Or slide along the spectrum to pick your own.</p>
        <HueSlider
          hue={hue}
          picked={sliderPicked}
          label="Your own icon color"
          onChange={(h) => {
            setHue(h);
            setColor(huePalette(h).accent);
          }}
        />
      </fieldset>
      <div className="flex items-center gap-3">
        <span className="text-sm text-muted">Preview</span>
        {style === 'image' && image ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={image} alt="" className="size-14 rounded-2xl object-cover" />
        ) : style === 'image' && hasImage ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={`/app-icons/icon-192.png?v=${version}`} alt="" className="size-14 rounded-2xl" />
        ) : style === 'letter' ? (
          <span className="grid size-14 place-items-center rounded-2xl text-2xl font-extrabold text-white" style={{ background: hex }}>
            {letter}
          </span>
        ) : (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={`data:image/svg+xml;utf8,${encodeURIComponent(tallySvg('rounded', hex))}`} alt="" className="size-14" />
        )}
      </div>
      <button className={`${buttonClass.primary} min-h-11`} disabled={pending || reading || (style === 'image' && !image && !hasImage)}>
        {pending ? 'Saving…' : 'Save name and icon'}
      </button>
      {note}
    </form>
  );
}
