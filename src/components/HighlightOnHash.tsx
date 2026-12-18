'use client';

import { useEffect } from 'react';
import { highlightId } from '@/lib/attention';

/** Classes the highlighted row wears for a moment. */
const FLASH = ['ring-2', 'ring-warn', 'bg-warn-soft'];
const FLASH_MS = 2500;

/**
 * Scrolls to the row a link's #hash names (`#connection-7`, `#account-3`) and highlights it for a
 * moment, so "Target Circle Card needs attention" lands on that card's Reconnect (QA 2026-12-18 B6).
 */
export function HighlightOnHash() {
  useEffect(() => {
    let timer: number | undefined;
    const show = () => {
      const id = highlightId(location.hash);
      const target = id ? document.getElementById(id) : null;
      if (!target) return;
      target.scrollIntoView({ block: 'center', behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
      target.classList.add(...FLASH);
      window.clearTimeout(timer);
      timer = window.setTimeout(() => target.classList.remove(...FLASH), FLASH_MS);
    };
    show();
    window.addEventListener('hashchange', show);
    return () => {
      window.removeEventListener('hashchange', show);
      window.clearTimeout(timer);
    };
  }, []);
  return null;
}
