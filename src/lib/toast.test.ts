import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { addToast, TOAST_LIMIT, TOAST_STACK_POSITION, toastClosesOnTap, toastLifetime } from './toast';

describe('toastLifetime', () => {
  it('lets a success go quickly', () => {
    expect(toastLifetime('success', false)).toBe(2500);
  });

  it('keeps an error until it is closed', () => {
    expect(toastLifetime('error', false)).toBeNull();
    expect(toastLifetime('error', true)).toBeNull();
  });

  it('leaves time to tap Undo', () => {
    expect(toastLifetime('success', true)).toBe(8000);
    expect(toastLifetime('info', true)).toBe(8000);
    expect(toastLifetime('info', false)).toBe(4000);
  });
});

describe('TOAST_STACK_POSITION', () => {
  it('puts toasts at the top on phones, over the top bar, away from the bottom menu and the buttons above it', () => {
    // Where the top bar's content starts (Shell's header: pt-[max(0.5rem,env(safe-area-inset-top))]).
    expect(TOAST_STACK_POSITION).toMatch(/(^| )top-\[max\(0\.5rem,env\(safe-area-inset-top\)\)\]/);
    expect(TOAST_STACK_POSITION).toMatch(/(^| )bottom-auto( |$)/);
    expect(TOAST_STACK_POSITION).not.toMatch(/(^| )bottom-24/);
  });

  it('moves them to the bottom wherever the phone bars are gone (md up), not only from lg', () => {
    const shell = readFileSync(join(process.cwd(), 'src/components/Shell.tsx'), 'utf8');
    expect(shell).toMatch(/<header className="[^"]*md:hidden/);
    expect(shell).toMatch(/<nav aria-label="Main" className="[^"]*md:hidden/);
    expect(TOAST_STACK_POSITION).toMatch(/(^| )md:top-auto( |$)/);
    expect(TOAST_STACK_POSITION).toMatch(/(^| )md:bottom-6( |$)/);
    expect(TOAST_STACK_POSITION).not.toMatch(/lg:/);
  });
});

describe('toastClosesOnTap', () => {
  it('lets a plain success or note close with a tap, so its words get the room the × took', () => {
    expect(toastClosesOnTap('success', false)).toBe(true);
    expect(toastClosesOnTap('info', false)).toBe(true);
  });

  it('keeps the × on errors and on toasts with Undo', () => {
    expect(toastClosesOnTap('error', false)).toBe(false);
    expect(toastClosesOnTap('success', true)).toBe(false);
  });
});

describe('addToast (polish 2026-12-18)', () => {
  const t = (id: number, text: string, tone: 'success' | 'error' | 'info' = 'success', action?: { label: string }) => ({ id, tone, text, action });

  it('shows one "Saved" for two saves in a row, the newest one (so its timer starts again)', () => {
    const list = addToast(addToast([], t(1, 'Saved')), t(2, 'Saved'));
    expect(list.map((x) => x.id)).toEqual([2]);
  });

  it('replaces an identical message wherever it is in the stack, keeping the others in order', () => {
    const list = [t(1, 'Saved'), t(2, 'Category deleted'), t(3, 'Plan saved', 'success', { label: 'Undo' })];
    expect(addToast(list, t(4, 'Saved')).map((x) => x.id)).toEqual([2, 3, 4]);
    expect(addToast(list, t(5, 'Plan saved', 'success', { label: 'Undo' })).map((x) => x.id)).toEqual([1, 2, 5]);
  });

  it('keeps different messages, tones or buttons apart', () => {
    const list = addToast(addToast(addToast([], t(1, 'Saved')), t(2, 'Saved', 'error')), t(3, 'Saved', 'success', { label: 'Undo' }));
    expect(list.map((x) => x.id)).toEqual([1, 2, 3]);
  });

  it('keeps one copy of an error that is repeated, still until it is closed', () => {
    const list = addToast(addToast([], t(1, 'No connection', 'error')), t(2, 'No connection', 'error'));
    expect(list).toEqual([t(2, 'No connection', 'error')]);
    expect(toastLifetime('error', false)).toBeNull();
  });

  it('shows at most three, dropping the oldest', () => {
    let list: ReturnType<typeof t>[] = [];
    for (let i = 1; i <= 5; i += 1) list = addToast(list, t(i, `Message ${i}`));
    expect(TOAST_LIMIT).toBe(3);
    expect(list.map((x) => x.id)).toEqual([3, 4, 5]);
  });
});
