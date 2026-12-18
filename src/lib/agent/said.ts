/**
 * Sentences Tally writes into an answer itself (a tool's `say`, such as the one net worth sentence or
 * the coffee search's two totals) are said once.
 *
 * Polish 2026-12-18 A4 took out exact repeats only. QA F2 (same day, staging) still saw the coffee
 * paragraph and "How am I doing?"'s Assets paragraph twice: Gemini was handed Tally's sentence in its
 * facts and wrote it back with **bold** figures, straight quotes or a "-" for "−", which an exact match
 * misses. So now (1) Gemini is never handed Tally's sentence as text (`withoutSaid`), only the figures
 * and a note that they're in the answer; and (2) whatever Gemini writes is read a sentence at a time,
 * and one that restates Tally's sentence is left out before it's shown (`repeatFilter`, while it
 * streams) and again in the saved answer (`withoutRepeats`).
 */

/** Compared without markdown, quote/dash styles, spacing, case or a closing stop. */
export function normalized(s: string): string {
  return s
    .replace(/\*\*|__|`/g, '')
    .replace(/(^|\s)[*_](?=\S)|(?<=\S)[*_](?=\s|$|[.,;:!?])/g, '$1')
    .replace(/[“”„"]/g, '"')
    .replace(/[‘’']/g, "'")
    .replace(/[−–—]/g, '-')
    .replace(/\s+/g, ' ')
    .toLowerCase()
    .trim()
    .replace(/[\s.!?;:,]+$/, '');
}

/** Dollar figures in a text, as cents ("$7,800" and "$7,800.00" are the same figure). */
export function figures(s: string): Set<number> {
  const out = new Set<number>();
  for (const m of s.matchAll(/\$\s?(\d[\d,]*)(?:\.(\d{1,2}))?(?![\d,]*\.?\d*\s?[KMB]\b)/g)) {
    out.add(Number(m[1]!.replace(/,/g, '')) * 100 + Number((m[2] ?? '0').padEnd(2, '0')));
  }
  return out;
}

/**
 * Whether one sentence of Gemini's says again what a sentence of Tally's says: one of its sentences
 * (however marked up), the whole of it, or two or more of its dollar figures and none of its own.
 */
export function restates(sentence: string, said: string): boolean {
  const u = normalized(sentence);
  if (u.length < 12) return false;
  const s = normalized(said);
  if (s.includes(u) || u.includes(s)) return true;
  const mine = figures(sentence);
  if (mine.size < 2) return false;
  const theirs = figures(said);
  return [...mine].every((f) => theirs.has(f));
}

/**
 * A text cut into sentences and the spaces between them (line breaks, or the space after . ! ?),
 * so joining the pieces gives the text back. Even indexes are sentences, odd ones separators.
 */
function pieces(text: string): string[] {
  return text.split(/(\n+|(?<=[.!?](?:\*\*|_|\*)?)[ \t]+(?=\S))/);
}

/** Gemini's words without the sentences that restate one of Tally's; the separators after them go too. */
function dropRestated(text: string, said: readonly string[]): string {
  const said_ = said.filter(Boolean);
  if (!said_.length || !text) return text;
  const parts = pieces(text);
  let out = '';
  for (let i = 0; i < parts.length; i += 2) {
    const sentence = parts[i]!;
    const sep = parts[i + 1] ?? '';
    if (said_.some((s) => restates(sentence, s))) {
      // Keep a line break that ends the paragraph, so the next paragraph doesn't join the one before
      // (once: no blank lines pile up where sentences went).
      if (sep.includes('\n') && !out.endsWith('\n')) out += sep;
      continue;
    }
    out += sentence + sep;
  }
  return out;
}

const tidy = (s: string) => s.replace(/[ \t]*\n[ \t]*/g, '\n').replace(/\n{3,}/g, '\n\n').replace(/ {2,}/g, ' ').trim();

/**
 * The answer with each of Tally's sentences once: the first copy written word for word (Tally's own,
 * put in when its tool ran) stays, and every other sentence that restates it, exactly or not, goes.
 */
export function withoutRepeats(text: string, said: readonly string[]): string {
  const keep: string[] = [];
  let out = text;
  for (const s of said) {
    if (!s) continue;
    const first = out.indexOf(s);
    if (first < 0) continue;
    // Tally's copy is set aside (a marker no sentence can restate) while the rest is read.
    const mark = `\u0000${keep.length}\u0000`;
    keep.push(s);
    out = out.slice(0, first) + mark + out.slice(first + s.length).split(s).join('');
  }
  out = dropRestated(out, said);
  out = out.replace(/\u0000(\d+)\u0000/g, (_, i: string) => keep[Number(i)]!);
  return out === text ? text : tidy(out);
}

/**
 * Gemini's words while they stream, held back to the end of each sentence so one that restates
 * Tally's is never shown (QA 2026-12-18 F2: the screen showed it twice until the answer was saved).
 * `said` is read at each sentence, so sentences added as tools run count from then on.
 */
export function repeatFilter(said: readonly string[]) {
  let held = '';
  return {
    /** What can be shown now: complete sentences, minus repeats. */
    push(text: string): string {
      held += text;
      const parts = pieces(held);
      if (parts.length < 3) return '';
      // The last piece may be a sentence still being written: keep it back.
      const ready = parts.slice(0, -1).join('');
      held = parts.at(-1)!;
      return dropRestated(ready, said);
    },
    /** The end of Gemini's turn: the rest, minus repeats. */
    flush(): string {
      const rest = dropRestated(held, said);
      held = '';
      return rest;
    },
  };
}

/**
 * A tool's facts as Gemini gets them: any of Tally's sentences in them is replaced by a pointer, so
 * Gemini has nothing to copy back (it did, with bold and straight quotes, QA 2026-12-18 F2). The
 * figures stay, for it to reason with.
 */
export function withoutSaid(facts: unknown, said: readonly string[]): unknown {
  const said_ = said.filter(Boolean);
  if (!said_.length) return facts;
  const walk = (v: unknown): unknown => {
    if (typeof v === 'string') return said_.some((s) => v.includes(s)) ? ALREADY_IN_ANSWER : v;
    if (Array.isArray(v)) return v.map(walk);
    if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, walk(x)]));
    return v;
  };
  return walk(facts);
}

/** What Gemini reads where one of Tally's sentences was. */
export const ALREADY_IN_ANSWER = 'Tally already wrote this in the answer, above your words. Do not say these figures again.';

/** Paragraphs said more than once, however marked up (none in a good answer; for checks and tests). */
export function repeatedParagraphs(text: string): string[] {
  const seen = new Set<string>();
  const twice: string[] = [];
  for (const p of text.split(/\n{2,}/).map(normalized).filter(Boolean)) {
    if (seen.has(p)) twice.push(p);
    seen.add(p);
  }
  return twice;
}
