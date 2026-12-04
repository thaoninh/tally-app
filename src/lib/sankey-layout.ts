import { money, moneyCompact } from './format';
import type { SankeyData } from './report';

/** Share of `basis`, e.g. "12.5%"; small shares keep two decimals. */
export const pct = (cents: number, basis: number) => {
  if (basis <= 0) return '0%';
  const p = (cents / basis) * 100;
  return `${p >= 10 || p === 0 ? Math.round(p * 10) / 10 : Math.round(p * 100) / 100}%`;
};

export type Box = { x: number; y: number; w: number; h: number };
export type LabelSide = 'left' | 'right' | 'top';
export type LaidOutNode = {
  index: number;
  x: number;
  y: number;
  w: number;
  h: number;
  side: LabelSide;
  /** Where the two label lines start (or end / centre, by `anchor`). */
  labelX: number;
  anchor: 'start' | 'end' | 'middle';
  line1Y: number;
  line2Y: number;
  name: string;
  amount: string;
  /** The space the label's two lines take up. */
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
 * - a name too long for its gap is cut short with "…".
 */
export function layoutSankey(data: SankeyData, width: number): SankeyLayout {
  const narrow = width < 560;
  const font = narrow ? 10 : 13;
  const nodeW = narrow ? 8 : 14;
  const barSpace = narrow ? 220 : 320; // pixels the biggest column's bars add up to
  const block = font * 2.5; // two label lines

  const cols = Math.max(...data.nodes.map((n) => n.column)) + 1;
  const step = cols > 1 ? (width - nodeW) / (cols - 1) : 0;
  const labelMax = Math.max(step - nodeW - 2 * LABEL_GAP, font * 3);
  const byCol = Array.from({ length: cols }, (_, c) => data.nodes.map((n, i) => ({ ...n, i })).filter((n) => n.column === c));
  const sideOf = (c: number): LabelSide => (c === 0 ? 'right' : c === 1 && cols > 2 && byCol[1]!.length === 1 ? 'top' : 'left');

  const colTotal = byCol.map((ns) => ns.reduce((s, n) => s + Math.max(n.cents, 0), 0));
  const scale = barSpace / Math.max(...colTotal, 1);
  const barH = (cents: number) => Math.max(cents, 0) * scale;
  const slotH = (c: number, cents: number) => (sideOf(c) === 'top' ? barH(cents) : Math.max(barH(cents), block));
  const colH = byCol.map((ns, c) => ns.reduce((s, n) => s + slotH(c, n.cents), 0) + SLOT_GAP * Math.max(ns.length - 1, 0));
  const top = MARGIN + (byCol.some((_, c) => sideOf(c) === 'top') ? block + SLOT_GAP : 0);
  const bodyH = Math.max(...colH);
  const height = Math.ceil(top + bodyH + MARGIN);

  const nodes: LaidOutNode[] = [];
  byCol.forEach((ns, c) => {
    const side = sideOf(c);
    const x = c * step;
    let y = top; // columns hang from the top, so "Total income" sits right under its label
    for (const n of ns) {
      const slot = slotH(c, n.cents);
      const h = barH(n.cents);
      const by = y + (slot - h) / 2;
      const cy = by + h / 2;
      const max = side === 'top' ? width - 2 * MARGIN : labelMax;
      const name = fit(`${n.emoji ? `${n.emoji} ` : ''}${n.name}`, font, max);
      const full = `${narrow ? moneyCompact(n.cents) : money(n.cents)} (${pct(n.cents, data.basis)})`;
      const amount = textWidth(full, font, true) <= max ? full : fit(narrow ? moneyCompact(n.cents) : money(n.cents), font, max, true);
      const labelW = Math.max(textWidth(name, font), textWidth(amount, font, true));
      const labelTop = side === 'top' ? top - SLOT_GAP - block : cy - block / 2;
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
        line1Y: labelTop + font,
        line2Y: labelTop + font * 2.2,
        name,
        amount,
        label: { x: boxX, y: labelTop, w: labelW, h: block },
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
