/**
 * Where "<bank> needs attention" leads: straight to that connection's row on Accounts (QA
 * 2026-12-18 B6), not the top of the page, where the Connections card is out of sight at the bottom.
 */

type Connection = { id: number; institutionName: string; status: string };

/** The id on a connection's row on Accounts. */
export const connectionAnchor = (id: number) => `connection-${id}`;

/** A link to one connection's row on Accounts. */
export const connectionHref = (id: number) => `/accounts#${connectionAnchor(id)}`;

/** The banner for connections that need you (Home and the top of Accounts), or null when all work. */
export function attentionBanner(connections: Connection[]): { text: string; href: string } | null {
  const broken = connections.filter((c) => c.status !== 'ok');
  if (broken.length === 0) return null;
  const names = [...new Set(broken.map((c) => c.institutionName))];
  const list = names.length <= 2 ? names.join(' and ') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`;
  return {
    text: `${list} need${broken.length === 1 ? 's' : ''} attention. Tap to reconnect.`,
    // The first one, in the order Accounts lists them; the others sit right next to it.
    href: connectionHref(broken[0]!.id),
  };
}

/** The row a link's #hash points at, when it's one Accounts can highlight; anything else is ignored. */
export function highlightId(hash: string): string | null {
  let id: string;
  try {
    id = decodeURIComponent(hash.replace(/^#/, ''));
  } catch {
    return null;
  }
  return /^(connection|account)-\d+$/.test(id) ? id : null;
}
