'use client';

import { offline } from '@/lib/friendly-error';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState, useTransition } from 'react';
import { saveColorTheme, saveThemeAppIcon } from '@/app/actions';
import { useToast } from '@/components/Feedback';
import { HueSlider } from '@/components/HueSlider';
import {
  chooseTheme,
  hueThemeKey,
  swatchBackground,
  slideTheme,
  themeAttributes,
  themeHue,
  themeIconBase,
  themePicker,
  THEMES,
  type Theme,
  type ThemeKey,
} from '@/lib/themes';

const MAIN = THEMES.filter((t) => !t.fun);
const FUN = THEMES.filter((t) => t.fun);
/** The --hue-* variables a slider-picked theme puts on the wrapper, to clear when switching away. */
const HUE_VARS = Object.keys(themeAttributes(hueThemeKey(0)).style ?? {});

/**
 * Pick Tally's color theme. The choice shows right away (the wrapper's data-theme is switched in the
 * page) and is saved for this person on all their devices.
 */
export function ThemeSettings({ theme, appIcon }: { theme: ThemeKey; appIcon: boolean }) {
  const router = useRouter();
  // What's chosen, what the page shows (a color being slid differs until it's let go) and where the
  // slider sits, changed only through the helpers in src/lib/themes.ts.
  const [picker, setPicker] = useState(() => themePicker(theme));
  const current = picker.chosen;
  const hue = picker.hue;
  const [iconOn, setIconOn] = useState(appIcon);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const detailsRef = useRef<HTMLDetailsElement>(null);

  // Close the "More fun themes" dropdown on a click outside it or on Escape.
  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (!detailsRef.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('pointerdown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  // Radios and the slider's ring follow what's shown, so a named theme can be tapped again after sliding.
  const picked = themeHue(picker.shown) !== null;

  const apply = (key: ThemeKey) => {
    const wrapper = document.querySelector<HTMLElement>('[data-theme]');
    if (!wrapper) return;
    const { 'data-theme': attribute, style } = themeAttributes(key);
    wrapper.setAttribute('data-theme', attribute);
    for (const name of HUE_VARS) wrapper.style.removeProperty(name);
    for (const [name, value] of Object.entries(style ?? {})) wrapper.style.setProperty(name, value);
  };

  const choose = (key: ThemeKey) => {
    const before = picker.chosen;
    const { next, paint, save } = chooseTheme(picker, key);
    setPicker(next);
    // A named theme replaces a color still being slid even when it was already the saved one.
    if (paint) apply(key);
    if (!save) return;
    setError(null);
    start(async () => {
      const result = await saveColorTheme(key).catch(offline);
      if (!result.ok) {
        setPicker(themePicker(before));
        apply(before);
        setError(result.error);
        toast.error(result.error);
        return;
      }
      toast.success('Saved: theme changed on all your devices');
      router.refresh();
    });
  };

  const option = (t: Theme) => {
    const checked = picker.shown === t.key;
    return (
      <label
        key={t.key}
        className="flex min-h-11 cursor-pointer items-center gap-2 rounded-xl border border-line bg-surface px-3 py-2 text-sm font-medium transition hover:bg-surface-2 has-[:checked]:border-ink has-[:checked]:ring-1 has-[:checked]:ring-ink has-[:focus-visible]:ring-2"
      >
        <input
          type="radio"
          name="color-theme"
          value={t.key}
          checked={checked}
          disabled={pending}
          onChange={() => {
            choose(t.key);
            if (t.fun) setOpen(false);
          }}
          className="sr-only"
        />
        <span aria-hidden className="size-6 shrink-0 rounded-full ring-1 ring-black/10" style={{ background: swatchBackground(t) }} />
        <span className="min-w-0 flex-1">{t.label}</span>
        {checked && <span className="text-xs text-muted">On</span>}
        {t.icon && <span aria-hidden className="text-lg leading-none">{t.icon}</span>}
      </label>
    );
  };

  const funPick = FUN.find((t) => t.key === picker.shown);

  const toggleIcon = (on: boolean) => {
    setIconOn(on);
    setError(null);
    start(async () => {
      const result = await saveThemeAppIcon(on).catch(offline);
      if (!result.ok) {
        setIconOn(!on);
        setError(result.error);
        toast.error(result.error);
        return;
      }
      toast.success(on ? 'Saved: the app icon follows your theme' : 'Saved: the app icon is back to the original');
      router.refresh();
    });
  };

  return (
    <fieldset>
      <legend className="text-sm font-medium">Color theme</legend>
      <p className="mb-2 text-xs text-muted">Changes the colors of buttons, links and the Home card. Teal is the original.</p>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">{MAIN.map(option)}</div>
      <details
        ref={detailsRef}
        open={open}
        onToggle={(e) => setOpen(e.currentTarget.open)}
        className="group/fun relative mt-2"
      >
        <summary
          className={`flex min-h-11 cursor-pointer list-none items-center gap-2 rounded-xl border px-3 py-2 text-sm font-medium transition hover:bg-surface-2 [&::-webkit-details-marker]:hidden ${
            funPick ? 'border-ink bg-surface ring-1 ring-ink' : 'border-dashed border-line bg-surface'
          }`}
        >
          {funPick ? (
            <>
              <span aria-hidden className="size-6 shrink-0 rounded-full ring-1 ring-black/10" style={{ background: swatchBackground(funPick) }} />
              <span className="min-w-0 flex-1">{funPick.label}</span>
              <span className="text-xs text-muted">On</span>
              <span aria-hidden className="text-lg leading-none">{funPick.icon}</span>
            </>
          ) : (
            <>
              <span aria-hidden className="text-lg leading-none">🎉</span>
              <span className="min-w-0 flex-1">
                More fun themes <span aria-hidden>{FUN.map((t) => t.icon).join('')}</span>
              </span>
            </>
          )}
          <svg aria-hidden viewBox="0 0 20 20" className="size-4 shrink-0 text-muted transition group-open/fun:rotate-180">
            <path d="M5 7.5 10 12.5 15 7.5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </summary>
        <div className="absolute inset-x-0 top-full z-20 mt-1 grid gap-1.5 rounded-xl border border-line bg-surface p-1.5 shadow-lg sm:grid-cols-2">
          {FUN.map(option)}
        </div>
      </details>
      <p className="mt-3 mb-1.5 text-xs text-muted">Or slide along the spectrum to pick your own color.</p>
      <HueSlider
        hue={hue}
        picked={picked}
        label="Your own theme color"
        onChange={(h) => {
          setPicker((p) => slideTheme(p, h));
          apply(hueThemeKey(h));
        }}
        onDone={(h) => choose(hueThemeKey(h))}
      />
      <label className="mt-3 flex cursor-pointer items-start gap-3 rounded-xl border border-line bg-surface px-3 py-2.5 text-sm">
        <input
          type="checkbox"
          checked={iconOn}
          disabled={pending}
          onChange={(e) => toggleIcon(e.target.checked)}
          className="mt-0.5 size-4 shrink-0 accent-[var(--accent)]"
        />
        <span className="min-w-0 flex-1">
          <span className="font-medium">Use this theme for the app icon too</span>
          <span className="mt-0.5 block text-xs text-muted">
            The browser tab icon and the icon you get when you add Tally to your Home Screen.
            {iconOn && ' On iPhone, an icon already on your Home Screen stays as it is: remove it and add Tally again to see the new one.'}
          </span>
        </span>
        {/* eslint-disable-next-line @next/next/no-img-element -- a tiny drawn icon, not a photo */}
        <img
          src={`${themeIconBase(iconOn ? current : 'teal')}icon-192.png`}
          alt=""
          width={36}
          height={36}
          className="size-9 shrink-0 rounded-lg shadow-sm"
        />
      </label>
      {error && <p className="mt-2 text-sm text-neg" role="status">{error}</p>}
    </fieldset>
  );
}
