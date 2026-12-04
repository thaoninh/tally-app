/** Colors that tell brokerages apart at a glance. Known ones get a familiar color. */
const KNOWN: [RegExp, string][] = [
  [/fidelity/i, '#368727'],
  [/schwab/i, '#00a0df'],
  [/vanguard/i, '#96151d'],
  [/e\*?trade|morgan stanley/i, '#6633cc'],
  [/robinhood/i, '#c5a200'],
  [/merrill|bank of america/i, '#e31837'],
  [/empower|principal/i, '#f26d21'],
];
const PALETTE = ['#0f766e', '#7c3aed', '#db2777', '#ea580c', '#0891b2', '#65a30d'];

export function institutionColor(name: string | null | undefined): string {
  const label = name ?? 'Other';
  const known = KNOWN.find(([pattern]) => pattern.test(label));
  if (known) return known[1];
  let hash = 0;
  for (const ch of label) hash = (hash * 31 + ch.charCodeAt(0)) >>> 0;
  return PALETTE[hash % PALETTE.length]!;
}
