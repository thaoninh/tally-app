/**
 * Plain-language text for an error shown to a person. Server actions used to return `error.message`
 * as is, and a ZodError's message is its issues as JSON, so a too-large amount showed a block of
 * `[{"origin":"number","code":"too_big",…}]`. Database and network errors were just as technical.
 *
 * Messages Tally writes on purpose (a `.min(1, 'Describe it…')` in a schema, an `Error('That card is
 * hidden')` in a server function) are kept as they are; only Zod's own wording and technical errors
 * are reworded.
 */

export type IssueLike = {
  code?: string;
  path?: readonly PropertyKey[];
  message?: string;
  minimum?: number | bigint;
  maximum?: number | bigint;
  inclusive?: boolean;
  origin?: string;
  expected?: string;
  format?: string;
  values?: readonly unknown[];
};

const GENERIC = 'Something went wrong. Please try again.';
const SERVER_SIDE = 'That didn’t work because of a problem on Tally’s side. Please try again.';
const UNREACHABLE = 'Tally couldn’t reach a service it needed. Wait a minute and try again.';

/** Zod's built-in wording (v4, and v3 for safety). A message that doesn't look like this was written by us. */
const ZOD_DEFAULT =
  /^(Invalid input|Invalid option|Invalid string|Invalid element|Invalid key|Invalid value|Invalid union|Invalid date|Invalid enum|Too small:|Too big:|Unrecognized key|Expected |Required$|Number must|String must|Array must)/;

/** Names for fields whose camel-case key doesn't read well on its own. */
const LABELS: Record<string, string> = {
  amountCents: 'Amount',
  balanceCents: 'Balance',
  paymentCents: 'Payment',
  jobIncomeCents: 'Job income',
  otherIncomeCents: 'Other income',
  spendingCents: 'Spending',
  investReturnPct: 'Investment return',
  homeGrowthPct: 'Home value growth',
  raisePct: 'Yearly raise',
  inflationPct: 'Spending rise',
  retireSpendingPct: 'Retirement spending',
  retireAge: 'Retirement age',
  currentAge: 'Age',
  endYear: 'End year',
  ratePercent: 'Interest rate',
};

/** "amountCents" → "Amount", "categoryId" → "Category", "balance_date" → "Balance date". */
export function fieldLabel(path: readonly PropertyKey[] | undefined): string | null {
  const key = [...(path ?? [])].reverse().find((p): p is string => typeof p === 'string');
  if (!key) return null;
  if (LABELS[key]) return LABELS[key];
  const words = key
    .replace(/(Cents|Id|Ids|Pct)$/, '')
    .replace(/_/g, ' ')
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .trim()
    .toLowerCase();
  return words ? words[0]!.toUpperCase() + words.slice(1) : null;
}

const isMoney = (path: readonly PropertyKey[] | undefined) => {
  const key = [...(path ?? [])].reverse().find((p): p is string => typeof p === 'string') ?? '';
  return /cents$/i.test(key);
};

/** 10000000000 cents → "$100,000,000", with cents only when there are any. Integer math only. */
function dollars(cents: number): string {
  const sign = cents < 0 ? '−' : '';
  const abs = Math.abs(Math.trunc(cents));
  const whole = Math.floor(abs / 100).toLocaleString('en-US');
  const part = abs % 100;
  return `${sign}$${whole}${part ? `.${String(part).padStart(2, '0')}` : ''}`;
}

/** Numbers as people write them; years and other four-digit numbers without a comma. */
const plain = (n: number | bigint) => {
  const v = Number(n);
  return Math.abs(v) < 10_000 ? String(Math.round(v * 10_000) / 10_000) : v.toLocaleString('en-US', { maximumFractionDigits: 4 });
};

/** One validation problem in words, e.g. "Amount must be $100,000,000 or less." */
export function friendlyIssue(issue: IssueLike): string {
  if (issue.message && !ZOD_DEFAULT.test(issue.message)) return issue.message;
  const label = fieldLabel(issue.path);
  const name = label ?? 'That value';
  const money = isMoney(issue.path);
  const show = (n: number | bigint) => (money ? dollars(Number(n)) : plain(n));
  switch (issue.code) {
    case 'too_big': {
      if (issue.maximum === undefined) break;
      if (issue.origin === 'string') return `${name} is too long: use at most ${plain(issue.maximum)} characters.`;
      if (issue.origin === 'array' || issue.origin === 'set') return `${name} can have at most ${plain(issue.maximum)} items.`;
      return issue.inclusive === false ? `${name} must be less than ${show(issue.maximum)}.` : `${name} must be ${show(issue.maximum)} or less.`;
    }
    case 'too_small': {
      if (issue.minimum === undefined) break;
      if (issue.origin === 'string') return Number(issue.minimum) <= 1 ? `${name} can’t be empty.` : `${name} is too short: use at least ${plain(issue.minimum)} characters.`;
      if (issue.origin === 'array' || issue.origin === 'set') return `Choose at least ${plain(issue.minimum)}.`;
      if (Number(issue.minimum) === 0 && issue.inclusive === false) return `${name} must be more than ${show(0)}.`;
      return issue.inclusive === false ? `${name} must be more than ${show(issue.minimum)}.` : `${name} must be at least ${show(issue.minimum)}.`;
    }
    case 'invalid_type':
      if (issue.expected === 'int' || issue.format === 'safeint') return money ? `${name} can have at most 2 decimal places.` : `${name} must be a whole number.`;
      if (issue.expected === 'number') return `${name} must be a number.`;
      return label ? `${label} is missing or isn’t valid.` : 'Something you entered is missing or isn’t valid.';
    case 'invalid_value':
    case 'invalid_enum_value':
      return label ? `Choose one of the options for ${label.toLowerCase()}.` : 'Choose one of the options.';
    case 'invalid_format':
    case 'invalid_string':
      if (issue.format === 'email') return 'Enter a valid email address.';
      if (issue.format === 'url') return 'Enter a valid web address.';
      return label ? `${label} isn’t in the right format.` : 'Something you entered isn’t in the right format.';
  }
  return label ? `That value isn’t valid: ${label.toLowerCase()}.` : 'Something you entered isn’t valid.';
}

function issuesOf(error: unknown): IssueLike[] | null {
  if (!error || typeof error !== 'object') return null;
  const issues = (error as { issues?: unknown }).issues;
  if (Array.isArray(issues) && issues.length && issues.every((i) => i && typeof i === 'object')) return issues as IssueLike[];
  return null;
}

/** A ZodError's message is `JSON.stringify(issues)`; read it back. */
function issuesFromText(text: string): IssueLike[] | null {
  const t = text.trim();
  if (!t.startsWith('[') || !t.endsWith(']')) return null;
  try {
    const parsed: unknown = JSON.parse(t);
    if (Array.isArray(parsed) && parsed.length && parsed.every((i) => i && typeof i === 'object' && ('code' in i || 'message' in i))) return parsed as IssueLike[];
  } catch {
    // Not JSON after all.
  }
  return null;
}

const fromIssues = (issues: IssueLike[]) => {
  const texts = [...new Set(issues.map(friendlyIssue))];
  return texts.slice(0, 2).join(' ');
};

/** Plain words for an error message string (also used for problems saved before this existed). */
export function friendlyMessage(text: string | null | undefined): string {
  const message = (text ?? '').trim();
  if (!message) return GENERIC;
  const issues = issuesFromText(message);
  if (issues) return fromIssues(issues);
  if (/^Failed query:/i.test(message) || /\bviolates (not-null|check|foreign key) constraint\b|syntax for type|out of range for type|relation ".*" does not exist|column ".*" does not exist|date\/time field value out of range/i.test(message))
    return SERVER_SIDE;
  if (/duplicate key value violates unique constraint/i.test(message)) return 'That already exists.';
  if (/\b(fetch failed|ECONNREFUSED|ECONNRESET|ETIMEDOUT|ENOTFOUND|EAI_AGAIN|socket hang up|network error)\b/i.test(message)) return UNREACHABLE;
  if (/\b(is not a function|Cannot read propert(y|ies) of|is not defined|undefined is not|Unexpected token|Maximum call stack)\b/i.test(message)) return SERVER_SIDE;
  if (/^NEXT_(REDIRECT|NOT_FOUND|HTTP_ERROR)/.test(message)) return GENERIC;
  return message;
}

/** Plain words for anything thrown: ZodErrors, Errors, strings. */
export function friendlyError(error: unknown): string {
  const issues = issuesOf(error);
  if (issues) return fromIssues(issues);
  if (error instanceof Error) return friendlyMessage(error.message);
  if (typeof error === 'string') return friendlyMessage(error);
  return GENERIC;
}

/** True when `friendlyMessage` reworded the text, so the original is worth keeping as detail. */
export const isReworded = (text: string) => friendlyMessage(text) !== text.trim();

const PROBLEM_AREAS: Record<string, string> = {
  'plaid-link': 'Connecting a bank',
  sync: 'Refreshing',
  holdings: 'Holdings',
  ai: 'AI answer',
  rentcast: 'Home values',
};

/**
 * A row of Settings → Recent problems in plain words: what part of Tally, what happened, and the
 * technical text (the original message when it was reworded, and any saved details) for "Details".
 */
export function problemView(e: { kind: string; message: string; details: string | null }): { area: string; text: string; technical: string | null } {
  const text = friendlyMessage(e.message);
  const parts: string[] = [];
  if (text !== e.message.trim()) parts.push(e.message);
  if (e.details) {
    let shown = e.details;
    try {
      const parsed = JSON.parse(e.details) as Record<string, unknown>;
      const lines = Object.entries(parsed)
        .filter(([, v]) => v !== null && v !== undefined && v !== '')
        .map(([k, v]) => `${k}: ${typeof v === 'string' ? v : JSON.stringify(v)}`);
      shown = lines.join('\n');
    } catch {
      // Not JSON: show it as saved.
    }
    if (shown) parts.push(shown);
  }
  return { area: PROBLEM_AREAS[e.kind] ?? 'Tally', text, technical: parts.length ? parts.join('\n') : null };
}

/** What a form says when the server action itself never answered (offline, dropped connection). */
export const NETWORK_ERROR = 'That didn’t work: Tally couldn’t reach the server. Check your connection and try again.';

/**
 * For `await someAction(...).catch(offline)`: a server action that never answered (offline, dropped
 * connection) throws, which would blank the page and lose what was typed; this turns it into the
 * usual `{ ok: false }` with a plain sentence, so the form shows it and keeps its input.
 */
export const offline = (): { ok: false; error: string } => ({ ok: false, error: NETWORK_ERROR });
