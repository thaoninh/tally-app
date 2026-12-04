/**
 * Dates for Ask Tally, worked out by code and never by the AI: Gemini only copies the words the
 * person used ("November 20", "yesterday", "the 1st"), so the same words always give the same date.
 *
 * Without a year, money that already moved (an income, an expense, a charge to find) means the most
 * recent such date on or before today: on 2026-12-04 "November 20" is 2026-11-20 and "December 10" is
 * 2025-12-10. Recurring income takes whichever is closer ("starting Jan 1" is the coming Jan 1, "since Nov 15" the
 * one just past).
 */

/** Which way to look when a date leaves out the year: back (money that moved), ahead, or whichever is closer. */
export type Lean = 'past' | 'future' | 'nearest';

const DAY = 86_400_000;
const toTime = (iso: string) => Date.parse(`${iso}T00:00:00Z`);
const toIso = (time: number) => new Date(time).toISOString().slice(0, 10);
export const addDays = (iso: string, days: number) => toIso(toTime(iso) + days * DAY);
const lastDay = (year: number, month: number) => new Date(Date.UTC(year, month, 0)).getUTCDate();
const pad = (n: number) => String(n).padStart(2, '0');

/** year, month 1–12, day → ISO, or null when that day doesn't exist (Feb 30). */
function ymd(year: number, month: number, day: number): string | null {
  if (month < 1 || month > 12 || day < 1 || day > lastDay(year, month)) return null;
  return `${year}-${pad(month)}-${pad(day)}`;
}

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const MONTH_WORD = '(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)';
const WEEKDAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
const WEEKDAY_WORD = '(sun|mon|tues?|wed(?:nes)?|thu(?:rs?)?|fri|sat(?:ur)?)(?:day)?';
const ORD = '(\\d{1,2})(?:st|nd|rd|th)?';

const monthIndex = (word: string) => MONTHS.indexOf(word.slice(0, 3).toLowerCase()) + 1;
const weekdayIndex = (word: string) => WEEKDAYS.findIndex((d) => d.startsWith(word.slice(0, 3).toLowerCase()));
const fullYear = (y: string) => (y.length === 2 ? 2000 + Number(y) : Number(y));

/** A month and day with no year: the latest one on or before today, or the first on or after it. */
function pickYear(month: number, day: number, today: string, lean: 'past' | 'future'): string | null {
  const year = Number(today.slice(0, 4));
  for (const y of lean === 'past' ? [year, year - 1, year - 2, year - 3, year - 4] : [year, year + 1, year + 2, year + 3, year + 4]) {
    const d = ymd(y, month, day);
    if (d && (lean === 'past' ? d <= today : d >= today)) return d;
  }
  return null;
}

/** "the 15th": this month's, or last month's when that's still ahead (next month's when looking forward). */
function pickMonth(day: number, today: string, lean: 'past' | 'future'): string | null {
  let year = Number(today.slice(0, 4));
  let month = Number(today.slice(5, 7));
  for (let i = 0; i < 4; i++) {
    const d = ymd(year, month, day);
    if (d && (lean === 'past' ? d <= today : d >= today)) return d;
    month += lean === 'past' ? -1 : 1;
    if (month === 0) [year, month] = [year - 1, 12];
    if (month === 13) [year, month] = [year + 1, 1];
  }
  return null;
}

function weekday(target: number, mode: string | undefined, today: string, lean: 'past' | 'future'): string {
  const now = new Date(toTime(today)).getUTCDay();
  if (mode === 'next') return addDays(today, ((target - now + 7) % 7) || 7);
  if (mode === 'last') return addDays(today, -(((now - target + 7) % 7) || 7));
  if (mode === 'this') return addDays(today, target - now);
  return lean === 'past' ? addDays(today, -((now - target + 7) % 7)) : addDays(today, (target - now + 7) % 7);
}

/** The date some words name, as YYYY-MM-DD, or null when they don't name one. */
export function parseDate(text: string | null | undefined, today: string, lean: Lean = 'past'): string | null {
  if (lean === 'nearest') {
    const back = parseDate(text, today, 'past');
    const ahead = parseDate(text, today, 'future');
    if (!back || !ahead) return back ?? ahead;
    return toTime(today) - toTime(back) < toTime(ahead) - toTime(today) ? back : ahead;
  }
  const t = (text ?? '').trim().toLowerCase().replace(/[,.]/g, ' ').replace(/\s+/g, ' ').replace(/^((on|the|for|from|starting|beginning|effective|until|through|by) )+/, '').trim();
  if (!t) return null;
  let m: RegExpMatchArray | null;
  if ((m = t.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/))) return ymd(Number(m[1]), Number(m[2]), Number(m[3]));
  if (t === 'today' || t === 'now') return today;
  if (t === 'yesterday') return addDays(today, -1);
  if (t === 'tomorrow') return addDays(today, 1);
  if (t === 'day before yesterday' || t === 'the day before yesterday') return addDays(today, -2);
  if ((m = t.match(/^(\d{1,3}|a|one|two|three) (day|week)s? ago$/))) {
    const n = { a: 1, one: 1, two: 2, three: 3 }[m[1]!] ?? Number(m[1]);
    return addDays(today, -n * (m[2] === 'week' ? 7 : 1));
  }
  if ((m = t.match(/^in (\d{1,3}) days?$/))) return addDays(today, Number(m[1]));
  if ((m = t.match(new RegExp(`^(?:(last|this|next|past) )?${WEEKDAY_WORD}$`)))) {
    return weekday(weekdayIndex(m[2]!), m[1] === 'past' ? 'last' : m[1], today, lean);
  }
  // "November 20", "Nov 20th 2025", "november 20 26"
  if ((m = t.match(new RegExp(`^${MONTH_WORD} ${ORD}(?: (\\d{4}|\\d{2}))?$`)))) {
    const [month, day] = [monthIndex(m[1]!), Number(m[2])];
    return m[3] ? ymd(fullYear(m[3]), month, day) : pickYear(month, day, today, lean);
  }
  // "20 November", "20th of Nov 2025"
  if ((m = t.match(new RegExp(`^${ORD}(?: of)? ${MONTH_WORD}(?: (\\d{4}))?$`)))) {
    const [month, day] = [monthIndex(m[2]!), Number(m[1])];
    return m[3] ? ymd(Number(m[3]), month, day) : pickYear(month, day, today, lean);
  }
  // "11/20", "11/20/2026", "11-20-26"
  if ((m = t.match(/^(\d{1,2})[/-](\d{1,2})(?:[/-](\d{4}|\d{2}))?$/))) {
    const [month, day] = [Number(m[1]), Number(m[2])];
    return m[3] ? ymd(fullYear(m[3]), month, day) : pickYear(month, day, today, lean);
  }
  // "January", "Jan 2027": the 1st of that month
  if ((m = t.match(new RegExp(`^(?:(?:first|1st|start) of )?${MONTH_WORD}(?: (\\d{4}))?$`)))) {
    const month = monthIndex(m[1]!);
    return m[2] ? ymd(Number(m[2]), month, 1) : pickYear(month, 1, today, lean);
  }
  if ((m = t.match(/^(?:next|first of next|start of next) month$/))) {
    const d = new Date(toTime(today));
    return toIso(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1));
  }
  // "the 1st", "15th"
  if ((m = t.match(/^(\d{1,2})(?:st|nd|rd|th)$/))) return pickMonth(Number(m[1]), today, lean);
  return null;
}

export type Period = { from: string; to: string };

/** A stretch of days some words name: "November", "last month", "this year", "2025", or one date. */
export function parsePeriod(text: string | null | undefined, today: string): Period | null {
  const t = (text ?? '').trim().toLowerCase().replace(/[,.]/g, ' ').replace(/\s+/g, ' ').replace(/^(in|during|for|from|on) /, '').trim();
  if (!t) return null;
  const year = Number(today.slice(0, 4));
  const month = Number(today.slice(5, 7));
  const monthSpan = (y: number, mo: number): Period => ({ from: ymd(y, mo, 1)!, to: ymd(y, mo, lastDay(y, mo))! });
  let m: RegExpMatchArray | null;
  if (t === 'this month') return monthSpan(year, month);
  if (t === 'last month') return month === 1 ? monthSpan(year - 1, 12) : monthSpan(year, month - 1);
  if (t === 'this year') return { from: `${year}-01-01`, to: `${year}-12-31` };
  if (t === 'last year') return { from: `${year - 1}-01-01`, to: `${year - 1}-12-31` };
  if (t === 'this week') return { from: addDays(today, -new Date(toTime(today)).getUTCDay()), to: today };
  if ((m = t.match(/^(?:the )?(?:last|past) (\d{1,3}) days$/))) return { from: addDays(today, -Number(m[1]) + 1), to: today };
  if ((m = t.match(/^(\d{4})$/))) return { from: `${m[1]}-01-01`, to: `${m[1]}-12-31` };
  if ((m = t.match(new RegExp(`^${MONTH_WORD}(?: (\\d{4}))?$`)))) {
    const mo = monthIndex(m[1]!);
    const y = m[2] ? Number(m[2]) : mo <= month ? year : year - 1;
    return monthSpan(y, mo);
  }
  const day = parseDate(t, today, 'past');
  return day ? { from: day, to: day } : null;
}

/** Where a date phrase sits in a sentence, for the built-in reader: the first one found. */
export function findDateText(sentence: string): string | null {
  const s = sentence.toLowerCase();
  const patterns = [
    /\b\d{4}-\d{1,2}-\d{1,2}\b/,
    new RegExp(`\\b${MONTH_WORD}\\.? \\d{1,2}(?:st|nd|rd|th)?(?:,? \\d{4})?\\b`),
    new RegExp(`\\b\\d{1,2}(?:st|nd|rd|th)?(?: of)? ${MONTH_WORD}(?: \\d{4})?\\b`),
    /\b\d{1,2}\/\d{1,2}(?:\/(?:\d{4}|\d{2}))?\b/,
    /\b(?:the )?day before yesterday\b/,
    /\b(?:today|yesterday|tomorrow)\b/,
    /\b(?:\d{1,3}|a|one|two|three) (?:day|week)s? ago\b/,
    new RegExp(`\\b(?:(?:last|this|next|past) )?(?:sunday|monday|tuesday|wednesday|thursday|friday|saturday)\\b`),
    /\bthe \d{1,2}(?:st|nd|rd|th)\b/,
  ];
  for (const p of patterns) {
    const m = s.match(p);
    if (m) return m[0];
  }
  return null;
}
