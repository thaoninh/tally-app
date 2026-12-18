/**
 * Whether a click on a link opens another page of the app in this tab, so the top progress bar should
 * show until it arrives. Not for new tabs (target, ⌘/Ctrl/Shift/Alt, middle click), downloads, other
 * sites, or a link to the page already shown (same path and search; a #hash alone doesn't load).
 */
export function opensAppPage(
  link: { href: string; target?: string | null; download?: boolean },
  current: string,
  click: { button: number; metaKey?: boolean; ctrlKey?: boolean; shiftKey?: boolean; altKey?: boolean } = { button: 0 },
): boolean {
  if (click.button !== 0 || click.metaKey || click.ctrlKey || click.shiftKey || click.altKey) return false;
  if (link.download) return false;
  if (link.target && link.target !== '_self') return false;
  let to: URL;
  let from: URL;
  try {
    from = new URL(current);
    to = new URL(link.href, from);
  } catch {
    return false;
  }
  if (to.origin !== from.origin) return false;
  if (to.protocol !== 'http:' && to.protocol !== 'https:') return false;
  return to.pathname !== from.pathname || to.search !== from.search;
}
