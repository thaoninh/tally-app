import { shiftMonth } from '@/lib/periods';

/**
 * The agent's built-in reader (bug #35): used when Gemini isn't set up, fails, or the daily limit is
 * reached. It picks which of the agent's tools a question is about from its words. Gemini does this
 * far better; this only has to get the common questions right.
 */

export type ToolCall =
  | { tool: 'investments' }
  | { tool: 'cash_flow'; month?: string }
  | { tool: 'this_week' }
  | { tool: 'upcoming'; days?: number }
  | { tool: 'net_worth' }
  | { tool: 'income' }
  | { tool: 'mortgages' }
  | { tool: 'connections' }
  | { tool: 'forecast' }
  | { tool: 'find_transactions'; query?: string; from?: string; to?: string }
  | { tool: 'make_change'; sentence: string };

const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];
const SHORT = MONTHS.map((m) => m.slice(0, 3));

/** "november", "nov", "last month", "this month" → "YYYY-MM"; a month name means the latest one not in the future. */
export function monthIn(text: string, today: string): string | undefined {
  const t = text.toLowerCase();
  const thisMonth = today.slice(0, 7);
  if (/\blast month\b/.test(t)) return shiftMonth(thisMonth, -1);
  if (/\bthis month\b/.test(t)) return thisMonth;
  const words = t.match(/[a-z]+/g) ?? [];
  for (const w of words) {
    let i = MONTHS.indexOf(w);
    // "may" is also a verb; only a short name or the full word counts, and "may i" doesn't.
    if (i < 0 && w !== 'may') i = SHORT.indexOf(w);
    if (i < 0) continue;
    if (w === 'may' && /\bmay (i|we|you)\b/.test(t)) continue;
    const year = Number(today.slice(0, 4));
    const month = i + 1;
    const ym = `${month > Number(today.slice(5, 7)) ? year - 1 : year}-${String(month).padStart(2, '0')}`;
    return ym;
  }
  return undefined;
}

const CHANGE_START = /^(please\s+)?(add|put|move|mark|record|log|enter|delete|remove|rename|set|stop|cancel|file|categori[sz]e|split|undo|i (just )?(cancell?ed|stopped))\b/;
const MONEY = /\$\s?\d/;

/** Which tools answer `text`. Never empty: a question it can't place gets this month's cash flow and what's coming up. */
export function builtInTools(text: string, today: string): ToolCall[] {
  const found = matchTools(text, today);
  return found.length ? found : [{ tool: 'cash_flow' }, { tool: 'upcoming', days: 14 }];
}

/**
 * The lookups a question clearly asks for, so they can start before Gemini has read it (Gemini
 * takes many seconds to pick tools). Empty when the words don't say, and for changes, which Gemini
 * should word for Ask Tally itself.
 */
export function prefetchTools(text: string, today: string): ToolCall[] {
  return matchTools(text, today).filter((c) => c.tool !== 'make_change');
}

function matchTools(text: string, today: string): ToolCall[] {
  const t = text.toLowerCase().trim();
  if (CHANGE_START.test(t) || (/\b(spent|paid|got paid|received|income of|bought)\b/.test(t) && MONEY.test(t) && !/\bhow much\b/.test(t))) {
    return [{ tool: 'make_change', sentence: text.trim() }];
  }
  const found = /\b(?:show|find|search|list|look up)(?: me)?(?: all)?(?: my| the)? (.+?) (?:charges?|transactions?|purchases?|payments?|orders?)\b/.exec(t);
  if (found) return [{ tool: 'find_transactions', query: found[1]!.trim() }];

  const out: ToolCall[] = [];
  const add = (call: ToolCall) => out.some((c) => c.tool === call.tool) || out.push(call);
  if (/\b(invest\w*|portfolio|stocks?|holdings?|brokerage|401 ?k|ira|roth|market|etf|shares?|fidelity|schwab)\b/.test(t)) add({ tool: 'investments' });
  if (/\bnet ?worth\b|\bworth\b|\bassets?\b|\bdebts?\b|\bowe\b/.test(t)) add({ tool: 'net_worth' });
  if (/\b(mortgages?|loans?|pay ?off|interest rate)\b/.test(t)) add({ tool: 'mortgages' });
  if (/\b(bills?|upcoming|due|coming up|next week|subscriptions?|renew\w*)\b/.test(t)) add({ tool: 'upcoming', days: /next week/.test(t) ? 7 : 14 });
  if (/\b(forecast|on track|retire\w*|future|next year|save for|savings goal)\b/.test(t)) add({ tool: 'forecast' });
  if (/\b(connections?|connected|sync\w*|refresh\w*|plaid|sign in|broken|not updating)\b/.test(t)) add({ tool: 'connections' });
  if (/\b(paychecks?|salary|(get|got|gets|been) paid|income|deposits?|earn\w*)\b/.test(t)) add({ tool: 'income' });
  const month = monthIn(t, today);
  if (/\b(this week|today|yesterday|lately|recently)\b/.test(t) && !month) add({ tool: 'this_week' });
  if (month || /\b(spen[dt]\w*|money go|cash ?flow|budget|categor\w*|expenses?|save[ds]?|saving|left over|rental|propert\w*|business)\b/.test(t)) {
    add({ tool: 'cash_flow', ...(month && { month }) });
  }
  return out;
}
