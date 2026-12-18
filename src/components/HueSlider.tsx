'use client';

import { useEffect, useRef, type KeyboardEvent } from 'react';
import { HUE_MAX, huePalette, spectrumGradient } from '@/lib/hue';

const TRACK = spectrumGradient();
const DONE_AFTER_MS = 400;
const MOVE_KEYS = new Set(['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End', 'PageUp', 'PageDown']);

/**
 * Slide along the color spectrum to pick a hue (Settings → Color theme, Settings → Name and icon).
 * `onChange` fires while sliding; `onDone` once the finger or mouse lets go or the arrow keys stop (a
 * short pause, so holding an arrow key saves once).
 */
export function HueSlider({
  hue,
  picked,
  label,
  disabled,
  onChange,
  onDone,
}: {
  hue: number;
  /** Whether the slider's color is the one in use (draws the ring and the swatch's "On"). */
  picked: boolean;
  label: string;
  disabled?: boolean;
  onChange: (hue: number) => void;
  onDone?: (hue: number) => void;
}) {
  const color = huePalette(hue).accent;
  const latest = useRef(onDone);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => {
    latest.current = onDone;
  });
  useEffect(() => () => clearTimeout(timer.current), []);
  const done = (e: { currentTarget: HTMLInputElement }) => {
    const value = Number(e.currentTarget.value);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => latest.current?.(value), DONE_AFTER_MS);
  };
  // Only keys that move the slider count (not the Tab that brought focus here).
  const keyDone = (e: KeyboardEvent<HTMLInputElement>) => {
    if (MOVE_KEYS.has(e.key)) done(e);
  };
  return (
    <div
      className={`flex items-center gap-3 rounded-xl border bg-surface px-3 py-2 ${picked ? 'border-ink ring-1 ring-ink' : 'border-line'}`}
    >
      <span aria-hidden className="size-6 shrink-0 rounded-full ring-1 ring-black/10" style={{ background: color }} />
      <input
        type="range"
        min={0}
        max={HUE_MAX}
        step={1}
        value={hue}
        disabled={disabled}
        aria-label={label}
        aria-valuetext={`${label}: ${color}`}
        onChange={(e) => onChange(Number(e.target.value))}
        onPointerUp={done}
        onKeyUp={keyDone}
        className="hue-slider min-w-0 flex-1"
        style={{ background: TRACK, ['--thumb' as string]: color }}
      />
      {picked && <span className="text-xs text-muted">On</span>}
    </div>
  );
}
