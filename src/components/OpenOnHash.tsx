'use client';

import { useEffect } from 'react';

/**
 * Opens the collapsed Settings section a link points at (for example /settings#household from
 * Getting started), and scrolls to it.
 */
export function OpenOnHash() {
  useEffect(() => {
    const open = () => {
      const id = decodeURIComponent(location.hash.slice(1));
      const target = id ? document.getElementById(id) : null;
      const details = target?.querySelector('details');
      if (details && !details.open) details.open = true;
      target?.scrollIntoView({ block: 'start' });
    };
    open();
    window.addEventListener('hashchange', open);
    return () => window.removeEventListener('hashchange', open);
  }, []);
  return null;
}
