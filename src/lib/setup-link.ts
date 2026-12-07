/**
 * The install page's "Open Setup" button carries the setup key after a # (bug #37), so Setup fills
 * it in and nobody has to find it again. What's after a # stays in the browser: it isn't sent to the
 * server or as a referrer. Setup removes it from the address bar as soon as it has read it.
 */

/** The setup key in an address's #key=…, or '' when there is none. */
export function keyFromHash(hash: string): string {
  const params = new URLSearchParams(hash.replace(/^#/, ''));
  return (params.get('key') ?? '').trim().slice(0, 200);
}
