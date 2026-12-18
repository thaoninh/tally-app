import { money, moneyCompact, percentOf } from './format';
import type { SankeyData } from './report';

/** Share of `basis`, e.g. "12.5%": the app's one percentage format (`percent`, one decimal). */
export const pct = (cents: number, basis: number) => percentOf(cents, basis);

/** A node's full name, amount and share, for its tooltip and the tap readout ("… of total spending"). */
export function sankeyNodeText(data: SankeyData, i: number) {
  const n = data.nodes[i]!;
  return `${n.emoji ? `${n.emoji} ` : ''}${n.name}: ${money(n.cents)} (${pct(n.cents, data.basis)} of ${data.basisLabel.toLowerCase()})`;
}

/** One line of the Sankey as a list: a bar's full name, its amount and share, and what it splits into. */
export type SankeyOutlineRow = { index: number; name: string; cents: number; amount: string; share: string; children: SankeyOutlineRow[] };

/**
 * The Sankey as a list (QA 2026-12-18: on a phone its labels wrap or cut, "Repairs & main…"): what
 * flows into the middle bar, the middle bar, and what it flows out to with each group's categories
 * under it. Every bar's own name and amount, with the same share as its label and tap readout, so the
 * list says exactly what the chart does. Bars reached by no link from the middle are left out (there
 * are none in `sankeyData`'s charts).
 */
export function sankeyOutline(data: SankeyData): { into: SankeyOutlineRow[]; middle: SankeyOutlineRow; out: SankeyOutlineRow[] } | null {
  const mid = data.nodes.findIndex((n) => n.column === 1);
  if (mid < 0) return null;
  const row = (i: number, children: SankeyOutlineRow[] = []): SankeyOutlineRow => {
    const n = data.nodes[i]!;
    return { index: i, name: `${n.emoji ? `${n.emoji} ` : ''}${n.name}`, cents: n.cents, amount: money(n.cents), share: pct(n.cents, data.basis), children };
  };
  const from = (i: number) => data.links.filter((l) => l.source === i).map((l) => l.target);
  return {
    into: data.links.filter((l) => l.target === mid).map((l) => row(l.source)),
    middle: row(mid),
    out: from(mid).map((g) => row(g, from(g).map((c) => row(c)))),
  };
}

/** Lines a long name may wrap onto before its end is cut with "…". */
export const MAX_NAME_LINES = 3;

export type Box = { x: number; y: number; w: number; h: number };
export type LabelSide = 'left' | 'right' | 'top';
export type LaidOutNode = {
  index: number;
  x: number;
  y: number;
  w: number;
  h: number;
  side: LabelSide;
  /** Where the label lines start (or end / centre, by `anchor`). */
  labelX: number;
  anchor: 'start' | 'end' | 'middle';
  /** The name, wrapped onto up to MAX_NAME_LINES lines. */
  nameLines: string[];
  /** Each name line's baseline. */
  nameYs: number[];
  /** The amount's line (the last one). */
  amountY: number;
  /** The whole name, for the tooltip and the tap readout. */
  fullName: string;
  /** Never cut: the whole amount with its share, else without it, else abbreviated ("$9.7K"). */
  amount: string;
  /** The space the label's lines take up. */
  label: Box;
};
export type LaidOutLink = { index: number; path: string; width: number; source: number; target: number };
export type SankeyLayout = { width: number; height: number; font: number; nodes: LaidOutNode[]; links: LaidOutLink[] };

const LABEL_GAP = 6; // between a bar and its label
const SLOT_GAP = 6; // between neighbouring labels / bars in a column
const MARGIN = 4;

/** Rough rendered width of `text`, kept on the generous side so a label never runs past its space. */
export function textWidth(text: string, font: number, bold = false) {
  let em = 0;
  for (const ch of text) {
    if (/[\u{FE00}-\u{FE0F}\u{200D}]/u.test(ch)) continue;
    else if (/\p{Extended_Pictographic}/u.test(ch)) em += 1.3;
    else if (/[ il.,'|!:;()]/.test(ch)) em += 0.36;
    else if (/[A-Z%$&@MW]/.test(ch)) em += 0.72;
    else em += 0.6;
  }
  return em * font * (bold ? 1.06 : 1);
}

/**
 * A name on one line, or wrapped at spaces onto up to `lines` lines (the last cut short with "…" only
 * if it still doesn't fit), so long category names stay readable instead of losing their ending (QA
 * finding 24; three lines on phones since QA 2026-12-18, where "Mortgage & rent (fixed part)" was cut).
 */
export function wrapName(text: string, font: number, max: number, lines = MAX_NAME_LINES): string[] {
  if (textWidth(text, font) <= max) return [text];
  const out: string[] = [];
  let words = text.split(' ');
  while (words.length && out.length < lines - 1) {
    let line = '';
    let i = 0;
    for (; i < words.length; i++) {
      const next = line ? `${line} ${words[i]}` : words[i]!;
      if (textWidth(next, font) > max) break;
      line = next;
    }
    // A single word longer than the space: cut it.
    if (!line) return [...out, fit(words.join(' '), font, max)];
    out.push(line);
    words = words.slice(i);
  }
  return words.length ? [...out, fit(words.join(' '), font, max)] : out;
}

/** The amount as it fits: with its share, then without, then abbreviated. Never cut with "…". */
export function fitAmount(cents: number, share: string, font: number, max: number): string {
  const options = [`${money(cents)} (${share})`, money(cents), `${moneyCompact(cents)} (${share})`, moneyCompact(cents)];
  return options.find((o) => textWidth(o, font, true) <= max) ?? options.at(-1)!;
}

function fit(text: string, font: number, max: number, bold = false) {
  if (textWidth(text, font, bold) <= max) return text;
  const chars = Array.from(text);
  while (chars.length > 1 && textWidth(`${chars.join('').trimEnd()}…`, font, bold) > max) chars.pop();
  return `${chars.join('').trimEnd()}…`;
}

/**
 * Places every bar and label of the Sankey so that no two labels overlap and no label crosses a bar:
 * - each node gets a slot at least as tall as its two-line label, so labels in a column can't collide
 *   however thin the bars are, and the chart grows taller with the number of nodes;
 * - every gap between columns holds one column's labels only: the first column is labelled to the
 *   right, the single "Total income" bar above its top, and the rest to the left;
 * - a name too long for its gap wraps onto up to three lines; an amount is never cut (fitAmount).
 */
export function layoutSankey(data: SankeyData, width: number): SankeyLayout {
  const narrow = width < 560;
  const font = narrow ? 10 : 13;
  const nodeW = narrow ? 8 : 14;
  const barSpace = narrow ? 220 : 320; // pixels the biggest column's bars add up to
  const lineH = font * 1.2;
  const blockFor = (nameLines: number) => font * 1.3 + lineH * nameLines; // the name's lines and the amount

  const cols = Math.max(...data.nodes.map((n) => n.column)) + 1;
  const step = cols > 1 ? (width - nodeW) / (cols - 1) : 0;
  const labelMax = Math.max(step - nodeW - 2 * LABEL_GAP, font * 3);
  const byCol = Array.from({ length: cols }, (_, c) => data.nodes.map((n, i) => ({ ...n, i })).filter((n) => n.column === c));
  const sideOf = (c: number): LabelSide => (c === 0 ? 'right' : c === 1 && cols > 2 && byCol[1]!.length === 1 ? 'top' : 'left');

  const colTotal = byCol.map((ns) => ns.reduce((s, n) => s + Math.max(n.cents, 0), 0));
  const scale = barSpace / Math.max(...colTotal, 1);
  const barH = (cents: number) => Math.max(cents, 0) * scale;
  const fullName = (n: SankeyData['nodes'][number]) => `${n.emoji ? `${n.emoji} ` : ''}${n.name}`;
  const lines = data.nodes.map((n) => wrapName(fullName(n), font, sideOf(n.column) === 'top' ? width - 2 * MARGIN : labelMax));
  const blockOf = (i: number) => blockFor(lines[i]!.length);
  const slotH = (c: number, n: { cents: number; i: number }) => (sideOf(c) === 'top' ? barH(n.cents) : Math.max(barH(n.cents), blockOf(n.i)));
  const colH = byCol.map((ns, c) => ns.reduce((s, n) => s + slotH(c, n), 0) + SLOT_GAP * Math.max(ns.length - 1, 0));
  const topNodes = byCol.flatMap((ns, c) => (sideOf(c) === 'top' ? ns : []));
  const top = MARGIN + (topNodes.length ? Math.max(...topNodes.map((n) => blockOf(n.i))) + SLOT_GAP : 0);
  const bodyH = Math.max(...colH);
  const height = Math.ceil(top + bodyH + MARGIN);

  const nodes: LaidOutNode[] = [];
  byCol.forEach((ns, c) => {
    const side = sideOf(c);
    const x = c * step;
    let y = top; // columns hang from the top, so "Total income" sits right under its label
    for (const n of ns) {
      const slot = slotH(c, n);
      const h = barH(n.cents);
      const by = y + (slot - h) / 2;
      const cy = by + h / 2;
      const max = side === 'top' ? width - 2 * MARGIN : labelMax;
      const nameLines = lines[n.i]!;
      const nb = blockOf(n.i);
      const amount = fitAmount(n.cents, pct(n.cents, data.basis), font, max);
      const labelW = Math.max(...nameLines.map((l) => textWidth(l, font)), textWidth(amount, font, true));
      const labelTop = side === 'top' ? top - SLOT_GAP - nb : cy - nb / 2;
      let labelX: number;
      let boxX: number;
      let anchor: LaidOutNode['anchor'];
      if (side === 'right') {
        labelX = x + nodeW + LABEL_GAP;
        boxX = labelX;
        anchor = 'start';
      } else if (side === 'left') {
        labelX = x - LABEL_GAP;
        boxX = labelX - labelW;
        anchor = 'end';
      } else {
        labelX = Math.min(Math.max(x + nodeW / 2, MARGIN + labelW / 2), width - MARGIN - labelW / 2);
        boxX = labelX - labelW / 2;
        anchor = 'middle';
      }
      nodes[n.i] = {
        index: n.i,
        x,
        y: by,
        w: nodeW,
        h,
        side,
        labelX,
        anchor,
        nameLines,
        nameYs: nameLines.map((_, k) => labelTop + font + lineH * k),
        amountY: labelTop + font + lineH * nameLines.length,
        fullName: fullName(n),
        amount,
        label: { x: boxX, y: labelTop, w: labelW, h: nb },
      };
      y += slot + SLOT_GAP;
    }
  });

  const outOff = new Map<number, number>();
  const inOff = new Map<number, number>();
  const links = data.links.map((l, index) => {
    const s = nodes[l.source]!;
    const t = nodes[l.target]!;
    const w = barH(l.value);
    const so = outOff.get(l.source) ?? 0;
    const to = inOff.get(l.target) ?? 0;
    outOff.set(l.source, so + w);
    inOff.set(l.target, to + w);
    const sx = s.x + s.w;
    const tx = t.x;
    const sy = s.y + so + w / 2;
    const ty = t.y + to + w / 2;
    const mx = (sx + tx) / 2;
    return { index, source: l.source, target: l.target, width: w, path: `M${sx},${sy} C${mx},${sy} ${mx},${ty} ${tx},${ty}` };
  });

  return { width, height, font, nodes, links };
}
