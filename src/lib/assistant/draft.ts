import { MAX_AMOUNT_CENTS } from '@/lib/amount-limit';
import { AREAS, INCOME_FREQUENCIES, MANUAL_ACCOUNT_TYPES, type IncomeFrequency, type ManualAccountType } from '@/db/schema';
import type { FeatureKey } from '@/lib/features';
import { findDateText } from './dates';

/**
 * What Ask Tally understood from a sentence, before anything is looked up: the action and the words
 * the person used. Gemini (or the built-in reader) fills these; the server then finds the rows,
 * works out dates and shows a card to confirm. Nothing here is trusted as an id or a date.
 */

/** Which transactions a request is about: "the Costco charge on Dec 2", "all Shell charges in November". */
export type Find = {
  text?: string;
  /** Positive cents; the sign comes from `kind`. */
  amountCents?: number;
  kind?: 'income' | 'expense';
  /** One day, give or take a few: "Dec 2", "yesterday". */
  dateText?: string;
  /** A stretch of days: "November", "last month", "this year". */
  periodText?: string;
  account?: string;
  /** Every match, not just one. */
  all?: boolean;
};

export type EntryChanges = {
  kind?: 'income' | 'expense';
  amountCents?: number;
  dateText?: string;
  description?: string;
  account?: string;
  category?: string;
  categoryId?: number;
  notes?: string;
};

export type Draft =
  | ({ tool: 'addEntry' } & EntryChanges)
  | { tool: 'editEntry'; find: Find; changes: EntryChanges }
  | { tool: 'deleteEntry'; find: Find }
  | {
      tool: 'addIncomeSource';
      name?: string;
      amountCents?: number;
      frequency?: IncomeFrequency;
      startText?: string;
      endText?: string;
      category?: string;
      categoryId?: number;
    }
  | {
      tool: 'editIncomeSource';
      source: string;
      name?: string;
      amountCents?: number;
      frequency?: IncomeFrequency;
      /** When a new amount starts ("starting Jan"); earlier deposits keep the old amount. */
      effectiveText?: string;
      endText?: string;
      enabled?: boolean;
      category?: string;
      categoryId?: number;
    }
  | { tool: 'setCategory'; find: Find; category?: string; categoryId?: number; remember?: boolean }
  | { tool: 'addRule'; match: string; category?: string; categoryId?: number }
  | { tool: 'setFlags'; find: Find; recurring?: boolean; fixedCost?: boolean; remember?: boolean }
  | { tool: 'updateTransaction'; find: Find; notes?: string; excluded?: boolean; merchant?: string }
  | { tool: 'stopUpcoming'; name: string }
  | { tool: 'resumeUpcoming'; name: string }
  // Version 2: less frequent changes.
  | {
      tool: 'editMortgage';
      /** Which mortgage, in the person's words ("home mortgage", "Elm St"). */
      mortgage?: string;
      balanceCents?: number;
      /** The day of that balance ("as of Dec 1"); today when left out. */
      dateText?: string;
      ratePercent?: number;
      paymentCents?: number;
      escrowCents?: number;
      paymentDay?: number;
      lender?: string;
    }
  | { tool: 'setHolding'; holding: string; account?: string; shares?: number; costPerShare?: number; costTotalCents?: number }
  | { tool: 'addHolding'; holding: string; ticker?: string; account?: string; percent?: number; shares?: number }
  | { tool: 'setCostBasis'; account?: string; costTotalCents?: number; shares?: number; avgPrice?: number }
  | { tool: 'chooseHomeValue'; home?: string; source?: HomeValueSource }
  | {
      tool: 'editForecast';
      raisePct?: number;
      inflationPct?: number;
      investReturnPct?: number;
      retireAge?: number;
      /** A one-time or monthly event: positive cents is money in, negative money out. */
      event?: { label: string; year?: number; kind: 'once' | 'monthly'; amountCents?: number; endYear?: number };
    }
  | { tool: 'addCategory'; name: string; kind?: 'income' | 'expense' | 'transfer'; property?: string; area?: CategoryArea; emoji?: string }
  | { tool: 'addProperty'; name: string }
  | { tool: 'renameCategory'; category: string; name?: string; emoji?: string }
  | { tool: 'editAccount'; account: string; nickname?: string; hidden?: boolean }
  | { tool: 'addAccount'; name: string; institution?: string; mask?: string; accountType?: ManualAccountType }
  | { tool: 'watchSymbol'; symbol: string }
  | { tool: 'unwatchSymbol'; symbol: string }
  | { tool: 'reportBug'; description: string }
  /** Not a change. `question`: a question about their money, which Tally answers from its pages instead. */
  | { tool: 'reply'; text: string; question?: boolean };

export const HOME_VALUE_SOURCES = ['manual', 'rentcast', 'county'] as const;
export type HomeValueSource = (typeof HOME_VALUE_SOURCES)[number];
export type CategoryArea = (typeof AREAS)[number];

export type ToolName = Draft['tool'];

export const TOOL_NAMES = [
  'addEntry',
  'editEntry',
  'deleteEntry',
  'addIncomeSource',
  'editIncomeSource',
  'setCategory',
  'addRule',
  'setFlags',
  'updateTransaction',
  'stopUpcoming',
  'resumeUpcoming',
  'editMortgage',
  'setHolding',
  'addHolding',
  'setCostBasis',
  'chooseHomeValue',
  'editForecast',
  'addCategory',
  'addProperty',
  'renameCategory',
  'editAccount',
  'addAccount',
  'watchSymbol',
  'unwatchSymbol',
  'reportBug',
  'reply',
] as const satisfies readonly ToolName[];

/** Actions that belong to a feature: offered only while that feature is on for this person. */
export const TOOL_FEATURE: Partial<Record<ToolName, FeatureKey>> = {
  editForecast: 'forecast',
  watchSymbol: 'investmentWatch',
  unwatchSymbol: 'investmentWatch',
  reportBug: 'bugReports',
};

/** At most this many actions from one sentence; each gets its own card. */
export const MAX_ACTIONS = 3;

/** The order Gemini fills an action's fields in: the action, then what it changes, then which rows. */
const FIELD_ORDER = [
  'tool',
  'kind',
  'amount',
  'date',
  'description',
  'account',
  'categoryId',
  'category',
  'notes',
  'name',
  'source',
  'frequency',
  'start',
  'end',
  'effective',
  'enabled',
  'match',
  'mortgage',
  'balance',
  'rate',
  'payment',
  'escrow',
  'paymentDay',
  'lender',
  'holding',
  'ticker',
  'shares',
  'costPerShare',
  'costTotal',
  'percent',
  'home',
  'valueSource',
  'raisePct',
  'inflationPct',
  'investReturnPct',
  'retireAge',
  'eventLabel',
  'eventKind',
  'eventYear',
  'eventEndYear',
  'property',
  'area',
  'emoji',
  'nickname',
  'hidden',
  'institution',
  'mask',
  'accountType',
  'symbol',
  'recurring',
  'fixedCost',
  'excluded',
  'merchant',
  'remember',
  'findText',
  'findAmount',
  'findKind',
  'findDate',
  'findPeriod',
  'findAccount',
  'all',
  'question',
  'reply',
] as const;

/** The answer Gemini is asked for: a flat list of fields, every one optional except the action. */
export const AI_SCHEMA = {
  type: 'OBJECT',
  properties: {
    actions: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          tool: { type: 'STRING', format: 'enum', enum: [...TOOL_NAMES] },
          kind: { type: 'STRING', format: 'enum', enum: ['income', 'expense'], nullable: true },
          amount: { type: 'NUMBER', nullable: true },
          date: { type: 'STRING', nullable: true },
          description: { type: 'STRING', nullable: true },
          account: { type: 'STRING', nullable: true },
          categoryId: { type: 'INTEGER', nullable: true },
          category: { type: 'STRING', nullable: true },
          notes: { type: 'STRING', nullable: true },
          findText: { type: 'STRING', nullable: true },
          findAmount: { type: 'NUMBER', nullable: true },
          findKind: { type: 'STRING', format: 'enum', enum: ['income', 'expense'], nullable: true },
          findDate: { type: 'STRING', nullable: true },
          findPeriod: { type: 'STRING', nullable: true },
          findAccount: { type: 'STRING', nullable: true },
          all: { type: 'BOOLEAN', nullable: true },
          remember: { type: 'BOOLEAN', nullable: true },
          recurring: { type: 'BOOLEAN', nullable: true },
          fixedCost: { type: 'BOOLEAN', nullable: true },
          excluded: { type: 'BOOLEAN', nullable: true },
          merchant: { type: 'STRING', nullable: true },
          name: { type: 'STRING', nullable: true },
          source: { type: 'STRING', nullable: true },
          frequency: { type: 'STRING', format: 'enum', enum: [...INCOME_FREQUENCIES], nullable: true },
          start: { type: 'STRING', nullable: true },
          end: { type: 'STRING', nullable: true },
          effective: { type: 'STRING', nullable: true },
          enabled: { type: 'BOOLEAN', nullable: true },
          match: { type: 'STRING', nullable: true },
          mortgage: { type: 'STRING', nullable: true },
          balance: { type: 'NUMBER', nullable: true },
          rate: { type: 'NUMBER', nullable: true },
          payment: { type: 'NUMBER', nullable: true },
          escrow: { type: 'NUMBER', nullable: true },
          paymentDay: { type: 'INTEGER', nullable: true },
          lender: { type: 'STRING', nullable: true },
          holding: { type: 'STRING', nullable: true },
          ticker: { type: 'STRING', nullable: true },
          shares: { type: 'NUMBER', nullable: true },
          costPerShare: { type: 'NUMBER', nullable: true },
          costTotal: { type: 'NUMBER', nullable: true },
          percent: { type: 'NUMBER', nullable: true },
          home: { type: 'STRING', nullable: true },
          valueSource: { type: 'STRING', format: 'enum', enum: [...HOME_VALUE_SOURCES], nullable: true },
          raisePct: { type: 'NUMBER', nullable: true },
          inflationPct: { type: 'NUMBER', nullable: true },
          investReturnPct: { type: 'NUMBER', nullable: true },
          retireAge: { type: 'INTEGER', nullable: true },
          eventLabel: { type: 'STRING', nullable: true },
          eventKind: { type: 'STRING', format: 'enum', enum: ['once', 'monthly'], nullable: true },
          eventYear: { type: 'INTEGER', nullable: true },
          eventEndYear: { type: 'INTEGER', nullable: true },
          property: { type: 'STRING', nullable: true },
          area: { type: 'STRING', format: 'enum', enum: [...AREAS], nullable: true },
          emoji: { type: 'STRING', nullable: true },
          nickname: { type: 'STRING', nullable: true },
          hidden: { type: 'BOOLEAN', nullable: true },
          institution: { type: 'STRING', nullable: true },
          mask: { type: 'STRING', nullable: true },
          accountType: { type: 'STRING', format: 'enum', enum: [...MANUAL_ACCOUNT_TYPES], nullable: true },
          symbol: { type: 'STRING', nullable: true },
          question: { type: 'BOOLEAN', nullable: true },
          reply: { type: 'STRING', nullable: true },
        },
        required: ['tool'],
        // Gemini fills fields in alphabetical order unless told otherwise; the action comes first so
        // it knows what it is doing before it fills the rest (staging, 2026-12-03).
        propertyOrdering: [...FIELD_ORDER],
      },
    },
  },
  required: ['actions'],
} as const;

/** Worked examples for the prompt: a request and the actions it should give. */
const EXAMPLES: [string, Record<string, unknown>[]][] = [
  ['I need to enter an income of $400 for the date November 20', [{ tool: 'addEntry', kind: 'income', amount: 400, date: 'November 20' }]],
  [
    'I paid $25 cash for a haircut yesterday, and put the Dec 2 payment from chk 8524 under Transfer',
    [
      { tool: 'addEntry', kind: 'expense', amount: 25, date: 'yesterday', description: 'Haircut', account: 'Cash', category: 'Grooming' },
      { tool: 'setCategory', category: 'Transfer', findText: 'payment from chk 8524', findDate: 'Dec 2' },
    ],
  ],
  ['put all Shell charges in November under Gas', [{ tool: 'setCategory', category: 'Gas & car', findText: 'Shell', findPeriod: 'November', all: true }]],
  ['always file Trader Joe’s as groceries', [{ tool: 'addRule', match: 'Trader Joe', category: 'Groceries' }]],
  ['change the $400 income on Nov 20 to $450', [{ tool: 'editEntry', amount: 450, findAmount: 400, findKind: 'income', findDate: 'Nov 20' }]],
  ['my paycheck goes up to $4,800 starting January', [{ tool: 'editIncomeSource', source: 'paycheck', amount: 4800, effective: 'January' }]],
  ['I cancelled Hulu', [{ tool: 'stopUpcoming', name: 'Hulu' }]],
  ['mark Netflix as recurring', [{ tool: 'setFlags', recurring: true, findText: 'Netflix' }]],
  ['Home mortgage balance is $412,300 as of Dec 1', [{ tool: 'editMortgage', mortgage: 'Home mortgage', balance: 412300, date: 'Dec 1' }]],
  ['I have 120 shares of ANT, cost $40 each', [{ tool: 'setHolding', holding: 'ANT', shares: 120, costPerShare: 40 }]],
  ['add VTSAX at 60% of the 401k', [{ tool: 'addHolding', holding: 'VTSAX', ticker: 'VTSAX', percent: 60, account: '401k' }]],
  ['use the county value for Whispering Woods', [{ tool: 'chooseHomeValue', home: 'Whispering Woods', valueSource: 'county' }]],
  ['add a $40k car purchase in 2028 and assume 4% raises', [{ tool: 'editForecast', eventLabel: 'Car purchase', eventKind: 'once', kind: 'expense', amount: 40000, eventYear: 2028, raisePct: 4 }]],
  ['add a Pet care category', [{ tool: 'addCategory', name: 'Pet care', kind: 'expense', area: 'personal' }]],
  ['call the Chase card Alex’s Visa', [{ tool: 'editAccount', account: 'Chase card', nickname: 'Alex’s Visa' }]],
  ['watch NVDA', [{ tool: 'watchSymbol', symbol: 'NVDA' }]],
  ['report a bug: the Income tab shows the wrong total', [{ tool: 'reportBug', description: 'The Income tab shows the wrong total' }]],
  ['categorize the Costco charge as Groceries', [{ tool: 'setCategory', category: 'Groceries', findText: 'Costco' }]],
  // Questions are answered by Tally itself from its pages (QA 2026-12-17): never refuse them.
  ['what did I spend on food last month?', [{ tool: 'reply', question: true }]],
];

export type PromptContext = {
  today: string;
  /** Actions whose feature is off for this person: not offered. */
  offTools?: ReadonlySet<ToolName>;
  accounts: string[];
  categories: { id: number; label: string; kind: string }[];
  incomeSources: string[];
  /** The pages that exist, from src/lib/agent/pages.ts, so a reply never names one that doesn't. */
  pages?: string;
};

/** What Gemini is told. Only names: no balances, amounts or transaction history leave Tally. */
export function assistantPrompt(text: string, ctx: PromptContext): string {
  // An action line starts "- name:" (or "- a / b:"); lines for actions that are off are left out.
  const offered = (line: string) => {
    const names = /^- ([\w /]+):/.exec(line)?.[1]?.split(' / ');
    return !names?.some((n) => ctx.offTools?.has(n as ToolName));
  };
  return [
    'You turn one request from a household finance app user into actions for the app. Return JSON only.',
    'Actions (field names in brackets):',
    '- addEntry: a one-time income or expense typed by hand [kind, amount, date, description, account, categoryId, notes].',
    '- editEntry: change an income or expense the user added by hand. Say which one with find* fields; new values in kind, amount, date, description, account, categoryId, notes.',
    '- deleteEntry: delete an income or expense the user added by hand [find*].',
    '- addIncomeSource: recurring income on the Income tab [name, amount (each deposit), frequency, start, end, categoryId].',
    '- editIncomeSource: change recurring income [source (its name), amount, frequency, effective (when a new amount starts), end, enabled (false to pause, true to resume), name, categoryId].',
    '- setCategory: file one transaction, or every match with all=true, under a category [find*, categoryId, remember=true only if the user says always/from now on for one merchant].',
    '- addRule: always file a merchant under a category [match (merchant words), categoryId].',
    '- setFlags: mark transactions recurring and/or fixed cost [find*, recurring, fixedCost, remember].',
    '- updateTransaction: notes, leave out of totals (excluded=true; excluded=false to count it again) or a better store name [find*, notes, excluded, merchant].',
    '- stopUpcoming: a predicted bill or deposit that will no longer happen, e.g. a cancelled subscription [name].',
    '- resumeUpcoming: expect a stopped one again [name].',
    '- editMortgage: a mortgage entered by hand [mortgage (which one), balance (dollars owed) with date (as of), rate (percent), payment (monthly principal and interest), escrow, paymentDay (1-31), lender].',
    '- setHolding: correct a holding the brokerage sends [holding (ticker or fund name), account, shares, costPerShare or costTotal (dollars)].',
    '- addHolding: a holding entered by hand in an account that has no holdings list [holding (name), ticker, account, percent (its share of the account), shares].',
    '- setCostBasis: what was put into an investment account in total [account, costTotal (dollars), or shares and costPerShare].',
    '- chooseHomeValue: which home value counts in net worth [home (property or mortgage name), valueSource: manual (your own), rentcast (estimate) or county].',
    '- editForecast: Forecast plan [raisePct, inflationPct, investReturnPct, retireAge, and/or one event: eventLabel, eventKind (once or monthly), kind (income for money in, expense for money out), amount (dollars; per month for monthly), eventYear, eventEndYear].',
    '- addCategory: a new category [name, kind (income, expense or transfer), area (personal, job, rental, business, card_benefit), property (to add a type under a rental property), emoji].',
    '- addProperty: a new rental or investment property [name].',
    '- renameCategory: rename a category or property, or change its emoji [category (its current name), name (new name), emoji].',
    '- editAccount: an account\'s nickname, or hide/show it [account, nickname, hidden].',
    '- addAccount: a card or account Plaid can\'t connect, entered by hand [name, institution, mask (last 4 digits), accountType].',
    '- watchSymbol / unwatchSymbol: add or remove a ticker on the Home watchlist [symbol].',
    '- reportBug: report a problem with the app [description, in the user\'s words].',
    'Never delete categories, mortgages, income sources, rules, holdings or accounts: answer with reply and say where to do it instead.',
    '- reply: not a request to change data. For a question about their money (balances, net worth, spending, income, bills, investments, mortgages), set question=true and leave reply empty: Tally looks the answer up itself. For anything else, put a short, friendly answer in reply.',
    ...(ctx.pages ? [ctx.pages] : []),
    'find* fields describe existing transactions: findText (store or description words), findAmount (dollars), findKind, findDate (one day), findPeriod (e.g. "November", "last month"), findAccount, all.',
    'Rules: amount and findAmount are positive dollars. Copy date words exactly as the user wrote them (e.g. "November 20", "yesterday", "the 1st"); never work out dates yourself.',
    'Pick categoryId only from the list below and put the same category\'s name in category; leave both out if none fits. kind is income for money in, expense for money out.',
    'Account names must come from the list below when the user names one; otherwise leave account null.',
    `Use one action per thing the user asks for, at most ${MAX_ACTIONS}. Fill in every field the user gave; leave out the rest.`,
    'Examples (they show category by name; give categoryId too when the category is in the list below):',
    ...EXAMPLES.filter(([, answer]) => !answer.some((a) => ctx.offTools?.has(a.tool as ToolName))).map(([request, answer]) => `Request: ${request}\nAnswer: ${JSON.stringify({ actions: answer })}`),
    `Today is ${ctx.today}.`,
    `Accounts that take hand entries: ${ctx.accounts.join('; ') || 'none'}.`,
    `Recurring income on the Income tab: ${ctx.incomeSources.join('; ') || 'none'}.`,
    'Categories (id: name, kind):',
    ...ctx.categories.map((c) => `${c.id}: ${c.label} (${c.kind})`),
    '',
    `User request: ${JSON.stringify(text)}`,
  ]
    .filter(offered)
    .join('\n');
}

const str = (v: unknown): string | undefined => (typeof v === 'string' && v.trim() ? v.trim().slice(0, 200) : undefined);
const bool = (v: unknown): boolean | undefined => (typeof v === 'boolean' ? v : undefined);
const int = (v: unknown): number | undefined => (typeof v === 'number' && Number.isInteger(v) && v > 0 ? v : undefined);
/**
 * Dollars as Gemini writes them → positive cents, up to $100,000,000 (`MAX_AMOUNT_CENTS`, the limit
 * included). Past it the amount is left out here, so an entry's card reads it from the sentence and
 * says the amount is too large.
 */
const cents = (v: unknown): number | undefined =>
  typeof v === 'number' && Number.isFinite(v) && v > 0 && Math.round(v * 100) <= MAX_AMOUNT_CENTS ? Math.round(v * 100) : undefined;
const kindOf = (v: unknown) => (v === 'income' || v === 'expense' ? v : undefined);
/** A plain number in a range (a rate, a percent, an age, a count of shares). */
const num = (v: unknown, min: number, max: number): number | undefined =>
  typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max ? v : undefined;
const oneOf = <T extends string>(v: unknown, list: readonly T[]): T | undefined => ((list as readonly unknown[]).includes(v) ? (v as T) : undefined);
const frequencyOf = (v: unknown) => (INCOME_FREQUENCIES as readonly unknown[]).includes(v) ? (v as IncomeFrequency) : undefined;

/** What Ask Tally can change, for a sentence that isn't a request it understood. */
export const CAN_DO =
  'I can answer questions about your money, and add, edit or delete income and expenses you enter by hand, change categories, rules and marks, recurring income, upcoming bills, mortgages, holdings, home values, the Forecast plan, accounts and your watchlist.';
/** A question that reached the change reader (inside the Tally agent's make_change). */
export const QUESTION_REPLY = 'That’s a question rather than a change. Ask it on its own and Tally will look it up.';

/** Drops the fields that weren't given, so a card only shows what was asked for. */
function compact<T extends object>(o: T): T {
  return Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as T;
}

function findOf(a: Record<string, unknown>): Find {
  return compact({
    text: str(a.findText),
    amountCents: cents(a.findAmount),
    kind: kindOf(a.findKind),
    dateText: str(a.findDate),
    periodText: str(a.findPeriod),
    account: str(a.findAccount),
    all: bool(a.all),
  });
}

function changesOf(a: Record<string, unknown>): EntryChanges {
  return compact({
    kind: kindOf(a.kind),
    amountCents: cents(a.amount),
    dateText: str(a.date),
    description: str(a.description),
    account: str(a.account),
    category: str(a.category),
    categoryId: int(a.categoryId),
    notes: str(a.notes),
  });
}

/** Gemini's answer → drafts, ignoring anything malformed. Never throws. */
export function draftsFromAi(answer: unknown): Draft[] {
  const list = (answer as { actions?: unknown })?.actions;
  if (!Array.isArray(list)) return [];
  const out: Draft[] = [];
  for (const raw of list.slice(0, MAX_ACTIONS)) {
    if (!raw || typeof raw !== 'object') continue;
    const a = raw as Record<string, unknown>;
    const draft = draftOf(a);
    if (draft) out.push(draft);
  }
  return out;
}

function draftOf(a: Record<string, unknown>): Draft | null {
  const category = { category: str(a.category), categoryId: int(a.categoryId) };
  switch (a.tool) {
    case 'addEntry':
      return { tool: 'addEntry', ...changesOf(a) };
    case 'editEntry':
      return { tool: 'editEntry', find: findOf(a), changes: changesOf(a) };
    case 'deleteEntry':
      return { tool: 'deleteEntry', find: findOf(a) };
    case 'addIncomeSource':
      return compact({
        tool: 'addIncomeSource' as const,
        name: str(a.name) ?? str(a.description),
        amountCents: cents(a.amount),
        frequency: frequencyOf(a.frequency),
        startText: str(a.start) ?? str(a.date),
        endText: str(a.end),
        ...category,
      });
    case 'editIncomeSource': {
      const source = str(a.source) ?? str(a.name);
      if (!source) return null;
      return compact({
        tool: 'editIncomeSource' as const,
        source,
        name: str(a.source) ? str(a.name) : undefined,
        amountCents: cents(a.amount),
        frequency: frequencyOf(a.frequency),
        effectiveText: str(a.effective) ?? str(a.start),
        endText: str(a.end),
        enabled: bool(a.enabled),
        ...category,
      });
    }
    case 'setCategory':
      return compact({ tool: 'setCategory' as const, find: findOf(a), ...category, remember: bool(a.remember) });
    case 'addRule': {
      const match = str(a.match) ?? str(a.findText) ?? str(a.merchant);
      return match ? compact({ tool: 'addRule' as const, match, ...category }) : null;
    }
    case 'setFlags':
      return compact({ tool: 'setFlags' as const, find: findOf(a), recurring: bool(a.recurring), fixedCost: bool(a.fixedCost), remember: bool(a.remember) });
    case 'updateTransaction':
      return compact({ tool: 'updateTransaction' as const, find: findOf(a), notes: str(a.notes), excluded: bool(a.excluded), merchant: str(a.merchant) });
    case 'stopUpcoming':
    case 'resumeUpcoming': {
      const name = str(a.name) ?? str(a.findText) ?? str(a.description);
      return name ? { tool: a.tool, name } : null;
    }
    case 'editMortgage':
      return compact({
        tool: 'editMortgage' as const,
        mortgage: str(a.mortgage) ?? str(a.name),
        balanceCents: cents(a.balance) ?? cents(a.amount),
        dateText: str(a.date),
        ratePercent: num(a.rate, 0, 30),
        paymentCents: cents(a.payment),
        // Escrow can be $0 (paid separately), so it isn't read like the other amounts.
        escrowCents: ((e) => (e === undefined ? undefined : Math.round(e * 100)))(num(a.escrow, 0, 1_000_000)),
        paymentDay: num(a.paymentDay, 1, 31),
        lender: str(a.lender),
      });
    case 'setHolding': {
      const holding = str(a.holding) ?? str(a.ticker);
      return holding
        ? compact({
            tool: 'setHolding' as const,
            holding,
            account: str(a.account),
            shares: num(a.shares, 0, 1e9),
            costPerShare: num(a.costPerShare, 0, 1e7),
            costTotalCents: cents(a.costTotal),
          })
        : null;
    }
    case 'addHolding': {
      const holding = str(a.holding) ?? str(a.ticker);
      return holding
        ? compact({ tool: 'addHolding' as const, holding, ticker: str(a.ticker), account: str(a.account), percent: num(a.percent, 0, 100), shares: num(a.shares, 0, 1e9) })
        : null;
    }
    case 'setCostBasis':
      return compact({
        tool: 'setCostBasis' as const,
        account: str(a.account),
        costTotalCents: cents(a.costTotal) ?? cents(a.amount),
        shares: num(a.shares, 0, 1e9),
        avgPrice: num(a.costPerShare, 0, 1e7),
      });
    case 'chooseHomeValue':
      return compact({ tool: 'chooseHomeValue' as const, home: str(a.home) ?? str(a.property), source: oneOf(a.valueSource, HOME_VALUE_SOURCES) });
    case 'editForecast': {
      const label = str(a.eventLabel) ?? str(a.description);
      const amount = cents(a.amount);
      const event = label
        ? compact({
            label: label.slice(0, 80),
            kind: oneOf(a.eventKind, ['once', 'monthly'] as const) ?? ('once' as const),
            year: num(a.eventYear, 1900, 2200),
            endYear: num(a.eventEndYear, 1900, 2200),
            amountCents: amount === undefined ? undefined : a.kind === 'income' ? amount : -amount,
          })
        : undefined;
      return compact({
        tool: 'editForecast' as const,
        raisePct: num(a.raisePct, -10, 30),
        inflationPct: num(a.inflationPct, -10, 30),
        investReturnPct: num(a.investReturnPct, -20, 30),
        retireAge: num(a.retireAge, 30, 100),
        event,
      });
    }
    case 'addCategory': {
      const name = str(a.name) ?? str(a.category);
      return name
        ? compact({
            tool: 'addCategory' as const,
            name: name.slice(0, 60),
            kind: oneOf(a.kind, ['income', 'expense', 'transfer'] as const),
            property: str(a.property),
            area: oneOf(a.area, AREAS),
            emoji: str(a.emoji)?.slice(0, 8),
          })
        : null;
    }
    case 'addProperty': {
      const name = str(a.name) ?? str(a.property);
      return name ? { tool: 'addProperty', name: name.slice(0, 60) } : null;
    }
    case 'renameCategory': {
      const category = str(a.category) ?? str(a.property);
      return category ? compact({ tool: 'renameCategory' as const, category, name: str(a.name)?.slice(0, 60), emoji: str(a.emoji)?.slice(0, 8) }) : null;
    }
    case 'editAccount': {
      const account = str(a.account);
      return account ? compact({ tool: 'editAccount' as const, account, nickname: str(a.nickname)?.slice(0, 40), hidden: bool(a.hidden) }) : null;
    }
    case 'addAccount': {
      const name = str(a.name) ?? str(a.account);
      return name
        ? compact({
            tool: 'addAccount' as const,
            name: name.slice(0, 80),
            institution: str(a.institution)?.slice(0, 80),
            mask: str(a.mask)?.replace(/\D/g, '').slice(-4) || undefined,
            accountType: oneOf(a.accountType, MANUAL_ACCOUNT_TYPES),
          })
        : null;
    }
    case 'watchSymbol':
    case 'unwatchSymbol': {
      const symbol = str(a.symbol) ?? str(a.ticker) ?? str(a.holding);
      return symbol ? { tool: a.tool, symbol: symbol.slice(0, 20) } : null;
    }
    case 'reportBug': {
      const description = typeof a.description === 'string' ? a.description.trim().slice(0, 2000) : undefined;
      return description ? { tool: 'reportBug', description } : null;
    }
    case 'reply': {
      const question = a.question === true;
      const text = str(a.reply) ?? (question ? QUESTION_REPLY : CAN_DO);
      return question ? { tool: 'reply', text, question } : { tool: 'reply', text };
    }
    default:
      return null;
  }
}

/**
 * When Gemini gives one new entry but leaves out its amount, money in or out, date or description,
 * fill those from the built-in reader when it found them in the same sentence. Only for a sentence
 * that gave a single action, so another action's amount is never borrowed.
 */
export function fillFromSentence(drafts: Draft[], sentence: string): Draft[] {
  if (drafts.length === 1 && drafts[0]!.tool === 'addEntry') {
    const read = readEntry(sentence);
    if (!read) return drafts;
    const d = drafts[0]!;
    return [
      {
        ...d,
        ...(d.amountCents === undefined && read.amountCents !== undefined && { amountCents: read.amountCents }),
        ...(d.kind === undefined && read.kind !== undefined && { kind: read.kind }),
        ...(d.dateText === undefined && read.dateText !== undefined && { dateText: read.dateText }),
        ...(d.description === undefined && read.description !== undefined && { description: read.description }),
      },
    ];
  }
  let changed = false;
  const filled = drafts.map((d): Draft => {
    // "categorize the Costco charge as Groceries": the category, when Gemini left it out (QA 2026-12-17).
    if ((d.tool === 'setCategory' || d.tool === 'addRule') && d.category === undefined && d.categoryId === undefined) {
      const category = categoryIn(sentence);
      if (category) return (changed = true), { ...d, category };
    }
    // "balance is $322,000 as of Dec 1": a mortgage balance's date, when Gemini left it out.
    if (d.tool === 'editMortgage' && d.balanceCents !== undefined && d.dateText === undefined) {
      const asOf = AS_OF.exec(sentence)?.[1]?.trim();
      if (asOf) return (changed = true), { ...d, dateText: asOf };
    }
    // "I have 500 shares of NVDA": the share count, when it is the only one in the sentence.
    if (d.tool === 'setHolding' && d.shares === undefined && d.costPerShare === undefined && d.costTotalCents === undefined) {
      const counts = [...sentence.matchAll(/\b(\d{1,3}(?:,\d{3})+|\d+(?:\.\d+)?)\s+shares?\b/gi)];
      if (counts.length === 1) return (changed = true), { ...d, shares: Number(counts[0]![1]!.replace(/,/g, '')) };
    }
    // "Add FXAIX to Alex 401(K) as 40% of the account": the account and the share.
    if (d.tool === 'addHolding' && (d.account === undefined || d.percent === undefined)) {
      const account = d.account ?? ACCOUNT_AFTER.exec(sentence)?.[1]?.trim();
      const percents = [...sentence.matchAll(/(\d+(?:\.\d+)?)\s?%/g)];
      const percent = d.percent ?? (percents.length === 1 ? Number(percents[0]![1]) : undefined);
      if (account !== d.account || percent !== d.percent) {
        changed = true;
        return { ...d, ...(account && { account }), ...(percent !== undefined && percent > 0 && percent <= 100 && { percent }) };
      }
    }
    // "500 shares of NVDA in Robinhood individual": the account.
    if (d.tool === 'setHolding' && d.account === undefined) {
      const account = ACCOUNT_IN.exec(sentence)?.[1]?.trim();
      if (account) return (changed = true), { ...d, account };
    }
    // "a $40k car purchase in 2028": the amount in the part of the sentence that names the event.
    if (d.tool === 'editForecast' && d.event && d.event.amountCents === undefined) {
      const label = d.event.label.toLowerCase();
      const part = clauses(sentence).find((c) => c.toLowerCase().includes(label) || label.split(/\s+/).every((w) => c.toLowerCase().includes(w)));
      const amount = part ? bigAmount(part) : undefined;
      if (part && amount !== undefined) {
        const moneyIn = /\b(income|inherit\w*|bonus|sell(?:ing)?|sale|windfall|receiv\w*)\b/i.test(part);
        return (changed = true), { ...d, event: { ...d.event, amountCents: moneyIn ? amount : -amount } };
      }
    }
    return d;
  });
  return changed ? filled : drafts;
}

const ACCOUNT_END = String.raw`(?=\s+(?:as|at|for|with|and|is|are|worth)\b|\s*[,;.]|$)`;
/** "to/in/into (my) Alex 401(K)" */
const ACCOUNT_AFTER = new RegExp(String.raw`\b(?:to|in|into)\s+(?:my\s+|the\s+|our\s+)?([A-Za-z][\w'’()&\- ]{1,50}?)` + ACCOUNT_END, 'i');
/** "in (my) Robinhood individual" */
const ACCOUNT_IN = new RegExp(String.raw`\bin\s+(?:my\s+|the\s+|our\s+)?([A-Za-z][\w'’()&\- ]{1,50}?)` + ACCOUNT_END, 'i');

const AS_OF = /\bas of\s+(.+?)(?=\s*(?:[,;.]|\band\b|$))/i;

/** "… as Groceries", "… under Gas & car", "… to the Travel category": what follows the last "as/under/to". */
function splitAtCategory(sentence: string): { before: string; category: string } | null {
  const s = sentence.trim().replace(/[.!]+$/, '');
  const all = [...s.matchAll(/\s(?:as|under|into|in|to)\s+/gi)];
  const last = all.at(-1);
  if (!last || last.index === undefined) return null;
  const category = s
    .slice(last.index + last[0].length)
    .replace(/^(?:the|my|our)\s+/i, '')
    .replace(/^category\s+/i, '')
    .replace(/\s+category$/i, '')
    .replace(/^["“']|["”']$/g, '')
    .trim();
  // "move it to my account", "as well", "in November": not a category.
  if (!/^[A-Za-z][\w'’&\- ]{1,40}$/.test(category) || /^(well|it|them|that|this|one|all|account|my account)$/i.test(category)) return null;
  if (findDateText(category.toLowerCase()) || /^(?:(?:last|this) month|january|february|march|april|may|june|july|august|september|october|november|december)$/i.test(category)) return null;
  return { before: s.slice(0, last.index), category };
}

/** The category a filing request names at its end, or undefined. */
export const categoryIn = (sentence: string): string | undefined => splitAtCategory(sentence)?.category;

/**
 * The built-in reader's filing request, for when Gemini isn't there: "categorize the Costco charge as
 * Groceries", "put the Dec 2 Shell charge under Gas", "file all Uber charges in November as Travel".
 */
export function readCategorize(sentence: string): Extract<Draft, { tool: 'setCategory' }> | null {
  const split = splitAtCategory(sentence);
  const verb = split && /^(?:please\s+)?(?:re-?)?(?:categori[sz]e|file|put|move|change)\s+(.+)$/i.exec(split.before);
  if (!split || !verb) return null;
  let what = verb[1]!.trim();
  const category = split.category;
  const all = /^(?:all|every)\b/i.test(what);
  // The date or month, when there is one ("on Dec 2", "from yesterday", "in November").
  let periodText: string | undefined;
  let dateText = findDateText(what.toLowerCase()) ?? undefined;
  const month = /\b(?:in|from|during)\s+((?:last|this)\s+month|january|february|march|april|may|june|july|august|september|october|november|december)\b/i.exec(what);
  if (month) {
    periodText = month[1]!;
    dateText = undefined;
    what = what.replace(month[0], ' ');
  }
  if (dateText) what = what.replace(new RegExp(String.raw`\b(?:on|from)?\s*${dateText.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\b`, 'i'), ' ');
  const text = what
    .replace(/^(?:all|every|the|my|our|that|this)\s+/i, '')
    .replace(/\b(?:the|my|our)\b/gi, ' ')
    .replace(/\b(?:charges?|purchases?|transactions?|payments?|expenses?|ones?)\b/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const amountCents = findAmount(text.toLowerCase());
  const words = text.replace(/\$\s?[\d,.]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (!words && !amountCents && !dateText && !periodText) return null;
  return compact({
    tool: 'setCategory' as const,
    find: compact({ text: words || undefined, amountCents, dateText, periodText, all: all || undefined }),
    category,
  });
}

/** The one amount in `text`, reading "$40k" and "$1.2 million"; none when there are two. */
function bigAmount(text: string): number | undefined {
  const all = [...text.matchAll(/\$\s?(\d{1,3}(?:,\d{3})+|\d+(?:\.\d+)?)\s?(k|thousand|m|million)?\b/gi)];
  if (all.length !== 1) return undefined;
  const [, digits, unit] = all[0]!;
  const scale = !unit ? 1 : /^k|thousand/i.test(unit) ? 1_000 : 1_000_000;
  const cents = Math.round(Number(digits!.replace(/,/g, '')) * scale * 100);
  return cents > 0 ? cents : undefined;
}

/** A sentence's parts, split at commas, semicolons and "and". */
function clauses(sentence: string): string[] {
  return sentence.split(/[,;]|\band\b/i).map((c) => c.trim()).filter(Boolean);
}

/** What Gemini gave, without any values, for the server log: "addEntry(kind,amountCents) setCategory(find.text)". */
export function draftShape(drafts: Draft[]): string {
  const keys = (o: object, prefix = ''): string[] =>
    Object.entries(o).flatMap(([k, v]) => (k === 'tool' ? [] : v && typeof v === 'object' && !Array.isArray(v) ? keys(v, `${prefix}${k}.`) : [`${prefix}${k}`]));
  return drafts.map((d) => `${d.tool}(${keys(d).join(',')})`).join(' ');
}

/* ---------- The built-in reader, for when Gemini isn't set up or doesn't answer ---------- */

const INCOME_WORDS = /\b(income|got paid|paid me|paycheck|salary|deposit(?:ed)?|received|earned|bonus|refund(?:ed)?|reimburse(?:d|ment)?|got \$|made \$|rent from)\b/;
const EXPENSE_WORDS = /\b(spent|spend|paid|pay|expense|bought|buy|purchase[d]?|cost|charged?|tip(?:ped)?)\b/;

/** "$1,234.56", "400 dollars", "40 bucks" → cents. */
export function findAmount(sentence: string): number | undefined {
  const m =
    sentence.match(/\$\s?(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d{1,2}))?\b/) ??
    sentence.match(/\b(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d{1,2}))?\s?(?:dollars?|bucks|usd)\b/i);
  if (!m) return undefined;
  const whole = Number(m[1]!.replace(/,/g, ''));
  const part = m[2] ? Number(m[2].padEnd(2, '0')) : 0;
  const total = whole * 100 + part;
  return total > 0 ? total : undefined;
}

/** Words for changes only Gemini can read: with one of these, the built-in reader doesn't guess an entry. */
const NOT_ONE_ENTRY =
  /\b(mortgage|balance|rate|shares?|holdings?|cost basis|categor(?:y|ies)|rules?|always|recurring|fixed cost|rename|nickname|hide|watch(?:list)?|forecast|raises?|retire|bug|county|rentcast|home value|property|under|file|mark|stop|cancel(?:led)?|resume|delete|remove|change|edit|update)\b|%/;

/**
 * Whether the built-in reader may answer for Gemini: one plain income or expense, with one amount.
 * "Almond Creek mortgage balance is $322,000, and add a $40k car purchase" is not, so it isn't
 * turned into an expense card when Gemini is busy (staging, 2026-12-04).
 */
export function readsAsOneEntry(sentence: string): boolean {
  const s = sentence.toLowerCase();
  const amounts = s.match(/\$\s?\d|\b\d[\d,.]*\s?(?:k|dollars|bucks)\b/g) ?? [];
  return amounts.length <= 1 && !NOT_ONE_ENTRY.test(s);
}

/**
 * Reads the common case without AI: an amount, money in or out, and a date, such as "I need to
 * enter an income of $400 for the date November 20" or "spent $35 at the farmers market yesterday".
 * Anything else returns null.
 */
export function readEntry(sentence: string): Extract<Draft, { tool: 'addEntry' }> | null {
  const s = sentence.toLowerCase();
  const amountCents = findAmount(s);
  if (!amountCents) return null;
  const kind: 'income' | 'expense' | undefined = INCOME_WORDS.test(s) ? 'income' : EXPENSE_WORDS.test(s) ? 'expense' : undefined;
  const dateText = findDateText(s) ?? undefined;
  const at = sentence.match(/\b(?:at|from|for)\s+(?:(?:the|a|an|my|our)\s+)?([A-Za-z][\w'&\- ]{1,60}?)(?=\s+(?:on|for|yesterday|today|last|this|in|with)\b|[.,!?]|$)/);
  let description = at?.[1]?.trim();
  if (description && (/^(the )?date\b/i.test(description) || (dateText && dateText.includes(description.toLowerCase())))) description = undefined;
  if (description) description = description.charAt(0).toUpperCase() + description.slice(1);
  return compact({ tool: 'addEntry' as const, kind, amountCents, dateText, description });
}

/** Anything but one hand entry: those deletes stay with Gemini or the page. */
const NOT_ONE_DELETE = /,|;|\b(and|also|then|all|every|categor(?:y|ies)|rules?|accounts?|holdings?|propert(?:y|ies)|mortgages?|watch(?:list)?|bugs?|sources?|recurring|upcoming|forecast|from)\b/i;

/**
 * Reads a plain "delete the Farmers market entry" (or "remove the $35 one on Nov 2") without AI
 * (QA 2026-12-18), so a delete still works while Gemini is busy. Ask Tally then finds the entry by
 * its exact name and asks before anything is deleted. Anything else returns null.
 */
export function readDelete(sentence: string): Extract<Draft, { tool: 'deleteEntry' }> | null {
  const verb = /^(?:please\s+)?(?:delete|remove)\s+(.+?)[.!]?$/i.exec(sentence.trim());
  if (!verb || NOT_ONE_DELETE.test(verb[1]!)) return null;
  let what = verb[1]!;
  const dateText = findDateText(what.toLowerCase()) ?? undefined;
  if (dateText) what = what.replace(new RegExp(String.raw`\b(?:on|from|for)?\s*${dateText.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\b`, 'i'), ' ');
  const amountCents = findAmount(what.toLowerCase());
  const text = what
    .replace(/\$\s?[\d,.]+(?:\s?(?:k|dollars|bucks)\b)?/gi, ' ')
    .replace(/\b(?:the|my|our|that|this|one|entry|entries|transaction|charge|i added|added by hand|by hand|by me)\b/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!text && !amountCents) return null;
  return { tool: 'deleteEntry', find: compact({ text: text || undefined, amountCents, dateText }) };
}
