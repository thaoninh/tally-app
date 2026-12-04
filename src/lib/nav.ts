/**
 * Whether a nav link points at the page being shown. Home matches only `/`;
 * other links match their own path and anything under it (`/accounts/statements`
 * lights up Accounts) but not a longer name that merely starts the same way.
 */
export function isActivePath(path: string, href: string): boolean {
  if (href === '/') return path === '/';
  return path === href || path.startsWith(`${href}/`);
}
