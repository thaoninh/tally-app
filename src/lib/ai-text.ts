/**
 * Gemini answers in Markdown (### headings, * bullets, **bold**). This turns that text into simple
 * blocks the app can show as real headings and lists, without rendering any HTML from the answer.
 */

export type Inline = { text: string; bold?: boolean; italic?: boolean };

export type Block =
  | { kind: 'heading'; content: Inline[] }
  | { kind: 'paragraph'; content: Inline[] }
  | { kind: 'list'; ordered: boolean; items: Inline[][] };

const HEADING = /^#{1,6}\s+(.*)$/;
const BULLET = /^[*\-•+]\s+(.*)$/;
const NUMBERED = /^\d+[.)]\s+(.*)$/;
// A whole line in bold, like "**This week**", is used as a heading too.
const BOLD_LINE = /^\*\*([^*]+?):?\*\*:?$/;

/** Splits one line into plain, **bold** and *italic* runs. Unpaired stars stay as written. */
export function parseInline(line: string): Inline[] {
  const runs: Inline[] = [];
  const pattern = /\*\*([^*]+?)\*\*|(?<![\w*])[*_](?![\s*_])([^*_]+?)(?<!\s)[*_](?![\w*])/g;
  let last = 0;
  for (const match of line.matchAll(pattern)) {
    const start = match.index ?? 0;
    if (start > last) runs.push({ text: line.slice(last, start) });
    if (match[1] !== undefined) runs.push({ text: match[1], bold: true });
    else runs.push({ text: match[2] ?? '', italic: true });
    last = start + match[0].length;
  }
  if (last < line.length) runs.push({ text: line.slice(last) });
  return runs.filter((r) => r.text.length > 0);
}

export function parseAiText(text: string): Block[] {
  const blocks: Block[] = [];
  let paragraph: string[] = [];
  let list: { ordered: boolean; items: Inline[][] } | null = null;

  const flush = () => {
    if (paragraph.length) blocks.push({ kind: 'paragraph', content: parseInline(paragraph.join(' ')) });
    if (list) blocks.push({ kind: 'list', ...list });
    paragraph = [];
    list = null;
  };

  for (const raw of text.replace(/\r\n?/g, '\n').split('\n')) {
    const line = raw.trim();
    if (!line) {
      flush();
      continue;
    }
    const heading = HEADING.exec(line) ?? BOLD_LINE.exec(line);
    if (heading) {
      flush();
      blocks.push({ kind: 'heading', content: parseInline((heading[1] ?? '').replace(/\*\*/g, '').trim()) });
      continue;
    }
    const bullet = BULLET.exec(line);
    const numbered = bullet ? null : NUMBERED.exec(line);
    const item = bullet ?? numbered;
    if (item) {
      const ordered = Boolean(numbered);
      if (paragraph.length || (list && list.ordered !== ordered)) flush();
      list ??= { ordered, items: [] };
      list.items.push(parseInline(item[1] ?? ''));
      continue;
    }
    if (list) {
      // A wrapped line right under a bullet belongs to that bullet.
      const items: Inline[][] = list.items;
      items[items.length - 1] = [...(items.at(-1) ?? []), { text: ' ' }, ...parseInline(line)];
      continue;
    }
    paragraph.push(line);
  }
  flush();
  return blocks;
}
