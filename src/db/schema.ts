import { sql } from 'drizzle-orm';
import {
  type AnyPgColumn,
  bigint,
  boolean,
  date,
  doublePrecision,
  foreignKey,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  serial,
  text,
  timestamp,
  uniqueIndex,
} from 'drizzle-orm/pg-core';

/* ---------- Sign-in (Better Auth) ---------- */

export const user = pgTable('user', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  email: text('email').notNull().unique(),
  emailVerified: boolean('email_verified').notNull().default(false),
  image: text('image'),
  createdAt: timestamp('created_at').notNull().defaultNow(),
  updatedAt: timestamp('updated_at').notNull().defaultNow(),
});

export const session = pgTable('session', {
  id: text('id').primaryKey(),
  expiresAt: timestamp('expires_at').notNull(),
  token: text('token').notNull().unique(),
  createdAt: timestamp('created_at').notNull().defaultNow(),
  updatedAt: timestamp('updated_at').notNull().defaultNow(),
  ipAddress: text('ip_address'),
  userAgent: text('user_agent'),
  userId: text('user_id')
    .notNull()
    .references(() => user.id, { onDelete: 'cascade' }),
});

export const account = pgTable('account', {
  id: text('id').primaryKey(),
  accountId: text('account_id').notNull(),
  providerId: text('provider_id').notNull(),
  userId: text('user_id')
    .notNull()
    .references(() => user.id, { onDelete: 'cascade' }),
  accessToken: text('access_token'),
  refreshToken: text('refresh_token'),
  idToken: text('id_token'),
  accessTokenExpiresAt: timestamp('access_token_expires_at'),
  refreshTokenExpiresAt: timestamp('refresh_token_expires_at'),
  scope: text('scope'),
  password: text('password'),
  createdAt: timestamp('created_at').notNull().defaultNow(),
  updatedAt: timestamp('updated_at').notNull().defaultNow(),
});

export const verification = pgTable('verification', {
  id: text('id').primaryKey(),
  identifier: text('identifier').notNull(),
  value: text('value').notNull(),
  expiresAt: timestamp('expires_at').notNull(),
  createdAt: timestamp('created_at').notNull().defaultNow(),
  updatedAt: timestamp('updated_at').notNull().defaultNow(),
});

/** Face ID, Touch ID or fingerprint sign-in keys (WebAuthn passkeys). Only public keys are stored. */
export const passkey = pgTable('passkey', {
  id: text('id').primaryKey(),
  name: text('name'),
  publicKey: text('public_key').notNull(),
  userId: text('user_id')
    .notNull()
    .references(() => user.id, { onDelete: 'cascade' }),
  credentialID: text('credential_id').notNull(),
  counter: integer('counter').notNull(),
  deviceType: text('device_type').notNull(),
  backedUp: boolean('backed_up').notNull(),
  transports: text('transports'),
  createdAt: timestamp('created_at'),
  aaguid: text('aaguid'),
});

/* ---------- Money ---------- */

const cents = (name: string) => bigint(name, { mode: 'number' });

/** One bank or brokerage login connected through Plaid. */
export const plaidItems = pgTable('plaid_items', {
  id: serial('id').primaryKey(),
  itemId: text('item_id').notNull().unique(),
  /** Encrypted with TOKEN_ENCRYPTION_KEY. Never sent to the browser. */
  accessToken: text('access_token').notNull(),
  institutionId: text('institution_id'),
  institutionName: text('institution_name').notNull(),
  /** 'banking' (checking, savings, cards) or 'investments' (brokerage, retirement). */
  kind: text('kind', { enum: ['banking', 'investments'] }).notNull(),
  cursor: text('cursor'),
  status: text('status', { enum: ['ok', 'login_required', 'error'] })
    .notNull()
    .default('ok'),
  error: text('error'),
  lastSyncedAt: timestamp('last_synced_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

export const ACCOUNT_TYPES = [
  'checking',
  'savings',
  'credit_card',
  'loan',
  'investment',
  'retirement',
  'real_estate',
  'other',
] as const;
export type AccountType = (typeof ACCOUNT_TYPES)[number];

export const accounts = pgTable('accounts', {
  id: serial('id').primaryKey(),
  plaidItemId: integer('plaid_item_id').references(() => plaidItems.id, { onDelete: 'set null' }),
  plaidAccountId: text('plaid_account_id').unique(),
  name: text('name').notNull(),
  /** A name you chose, shown instead of the bank's, such as "Robinhood HSA". The bank's name is kept. */
  nickname: text('nickname'),
  officialName: text('official_name'),
  mask: text('mask'),
  type: text('type', { enum: ACCOUNT_TYPES }).notNull(),
  subtype: text('subtype'),
  institutionName: text('institution_name'),
  /** Signed: what you have is positive, what you owe (cards, loans) is negative. */
  balanceCents: cents('balance_cents').notNull().default(0),
  availableCents: cents('available_cents'),
  limitCents: cents('limit_cents'),
  balanceUpdatedAt: timestamp('balance_updated_at', { withTimezone: true }),
  /** What you put in, typed by hand for investment accounts whose brokerage reports no holdings or cost. */
  costBasisCents: cents('cost_basis_cents'),
  /** When the cost basis was worked out as shares × average cost, the two numbers typed (null when the total was typed). */
  costShares: doublePrecision('cost_shares'),
  /** Average cost per share, in dollars (can go past cents, such as 58.1234). */
  costAvgPrice: doublePrecision('cost_avg_price'),
  hidden: boolean('hidden').notNull().default(false),
  /** Which card this is (a key of `CARD_PRODUCTS` or of `card_products`), chosen on Card fees vs. benefits; null = guessed. */
  cardProduct: text('card_product'),
  /** Someone said this isn't a duplicate of the same-looking accounts (Accounts' "Not a duplicate"), with why. */
  notDuplicateAt: timestamp('not_duplicate_at', { withTimezone: true }),
  notDuplicateReason: text('not_duplicate_reason'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

/** What to show for an account: your nickname if you gave it one, otherwise the bank's name. */
export const accountLabel = sql<string>`coalesce(${accounts.nickname}, ${accounts.name})`;

export const balanceHistory = pgTable(
  'balance_history',
  {
    accountId: integer('account_id')
      .notNull()
      .references(() => accounts.id, { onDelete: 'cascade' }),
    date: date('date', { mode: 'string' }).notNull(),
    balanceCents: cents('balance_cents').notNull(),
  },
  (t) => [primaryKey({ columns: [t.accountId, t.date] })],
);

/**
 * Which part of your finances a category belongs to. Reports split income and spending by area:
 * job income, business investment (investment properties: rent and their costs, by property),
 * business, credit card benefits, and personal. The 'rental' key is shown as Business investment.
 */
export const AREAS = ['personal', 'job', 'rental', 'business', 'card_benefit'] as const;
/** Kinds of account you can add by hand (cards and accounts Plaid can't connect). */
export const MANUAL_ACCOUNT_TYPES = ['credit_card', 'checking', 'savings', 'loan', 'other'] as const;
export type ManualAccountType = (typeof MANUAL_ACCOUNT_TYPES)[number];
export type Area = (typeof AREAS)[number];

/** 'group' is a heading such as one investment property; transactions go in the types under it. */
export const CATEGORY_KINDS = ['income', 'expense', 'transfer', 'group'] as const;
export type CategoryKind = (typeof CATEGORY_KINDS)[number];

export const categories = pgTable(
  'categories',
  {
    id: serial('id').primaryKey(),
    name: text('name').notNull(),
    kind: text('kind', { enum: CATEGORY_KINDS }).notNull(),
    area: text('area', { enum: AREAS }).notNull().default('personal'),
    emoji: text('emoji').notNull().default('•'),
    sortOrder: integer('sort_order').notNull().default(0),
    /** The property (or other heading) this type belongs to. */
    parentId: integer('parent_id').references((): AnyPgColumn => categories.id, { onDelete: 'cascade' }),
  },
  (t) => [uniqueIndex('categories_parent_name').on(sql`coalesce(${t.parentId}, 0)`, sql`lower(${t.name})`)],
);

export const TRANSACTION_SOURCES = ['plaid', 'report', 'statement', 'manual'] as const;
export type TransactionSource = (typeof TRANSACTION_SOURCES)[number];

export const transactions = pgTable(
  'transactions',
  {
    id: serial('id').primaryKey(),
    accountId: integer('account_id')
      .notNull()
      .references(() => accounts.id, { onDelete: 'cascade' }),
    plaidTransactionId: text('plaid_transaction_id').unique(),
    date: date('date', { mode: 'string' }).notNull(),
    /** Negative is money out, positive is money in. */
    amountCents: cents('amount_cents').notNull(),
    /** The description from the bank. */
    name: text('name').notNull(),
    /** A cleaner name to show, from Plaid or from you. */
    merchant: text('merchant'),
    plaidCategory: text('plaid_category'),
    categoryId: integer('category_id').references(() => categories.id, { onDelete: 'set null' }),
    /** How the category was set: guessed by the app, by one of your rules, or by you. */
    categorizedBy: text('categorized_by', { enum: ['auto', 'rule', 'user'] }),
    notes: text('notes'),
    pending: boolean('pending').notNull().default(false),
    /** Left out of reports, for example a refund you do not want counted. */
    excluded: boolean('excluded').notNull().default(false),
    /** Repeats on a schedule, such as a subscription or a bill. */
    recurring: boolean('recurring').notNull().default(false),
    /** A cost that stays about the same every time, such as rent or insurance. */
    fixedCost: boolean('fixed_cost').notNull().default(false),
    /**
     * Where it came from: 'plaid' (a connected account) or 'report' (filled in from another app's
     * export, for an account or dates Plaid doesn't cover) or 'statement' (a statement file downloaded
     * from a card Plaid can't connect, such as Amex) or 'manual' (typed in by you, bug #29).
     */
    source: text('source', { enum: TRANSACTION_SOURCES }).notNull().default('plaid'),
    /** The row's id in the export it came from, so loading the same export twice adds nothing. */
    importId: text('import_id').unique(),
    /** Who typed it in, for a transaction added by hand (bug #22); null for bank, report and statement rows. */
    createdBy: text('created_by').references(() => user.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('transactions_date').on(t.date),
    index('transactions_account').on(t.accountId, t.date),
    index('transactions_category').on(t.categoryId),
  ],
);

/** "When the merchant or description contains X, mark it recurring and/or a fixed cost." */
export const merchantFlags = pgTable(
  'merchant_flags',
  {
    id: serial('id').primaryKey(),
    match: text('match').notNull(),
    recurring: boolean('recurring').notNull().default(false),
    fixedCost: boolean('fixed_cost').notNull().default(false),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex('merchant_flags_match').on(sql`lower(${t.match})`)],
);

/** "When the merchant or description contains X, use category Y." */
export const rules = pgTable('rules', {
  id: serial('id').primaryKey(),
  match: text('match').notNull(),
  accountId: integer('account_id').references(() => accounts.id, { onDelete: 'cascade' }),
  categoryId: integer('category_id')
    .notNull()
    .references(() => categories.id, { onDelete: 'cascade' }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

export const securities = pgTable('securities', {
  id: serial('id').primaryKey(),
  plaidSecurityId: text('plaid_security_id').notNull().unique(),
  ticker: text('ticker'),
  name: text('name').notNull(),
  type: text('type'),
  isCash: boolean('is_cash').notNull().default(false),
});

export const holdings = pgTable(
  'holdings',
  {
    accountId: integer('account_id')
      .notNull()
      .references(() => accounts.id, { onDelete: 'cascade' }),
    securityId: integer('security_id')
      .notNull()
      .references(() => securities.id, { onDelete: 'cascade' }),
    quantity: doublePrecision('quantity').notNull(),
    price: doublePrecision('price').notNull(),
    priceDate: date('price_date', { mode: 'string' }),
    valueCents: cents('value_cents').notNull(),
    costBasisCents: cents('cost_basis_cents'),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.accountId, t.securityId] })],
);

/**
 * Your correction to a holding the brokerage sends, for when its numbers lag (shares you sold
 * yesterday still showing) or it has no cost basis. Either field may be left to the brokerage.
 * It applies only while the brokerage still sends what it sent when you saved it
 * (`plaidQuantity`, `plaidCostBasisCents`); once its numbers change, sync deletes it.
 */
export const holdingOverrides = pgTable(
  'holding_overrides',
  {
    accountId: integer('account_id').notNull(),
    securityId: integer('security_id').notNull(),
    /** Shares you own, or null to keep the brokerage's. */
    quantity: doublePrecision('quantity'),
    /** Total you paid, or null to keep the brokerage's. */
    costBasisCents: cents('cost_basis_cents'),
    plaidQuantity: doublePrecision('plaid_quantity').notNull(),
    plaidCostBasisCents: cents('plaid_cost_basis_cents'),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.accountId, t.securityId] }),
    foreignKey({ columns: [t.accountId, t.securityId], foreignColumns: [holdings.accountId, holdings.securityId] }).onDelete('cascade'),
  ],
);

/** Per-person preferences. The phone number is only sent to Plaid, to skip its phone screen. */
export const userSettings = pgTable('user_settings', {
  userId: text('user_id')
    .primaryKey()
    .references(() => user.id, { onDelete: 'cascade' }),
  /** E.164, for example +14155550123. */
  phoneNumber: text('phone_number'),
  /** Notify about a single charge at or above this amount. Null turns these alerts off. */
  notifyLargeChargeCents: bigint('notify_large_charge_cents', { mode: 'number' }).default(50000),
  notifyReview: boolean('notify_review').notNull().default(true),
  notifyConnections: boolean('notify_connections').notNull().default(true),
  /** Every new transaction a refresh brings in. */
  notifyNewTransactions: boolean('notify_new_transactions').notNull().default(true),
  /** Sunday morning: the transactions Tally expects in the coming week. */
  notifyWeekAhead: boolean('notify_week_ahead').notNull().default(true),
  /** How Investments → Holdings is sorted, as "key:dir" (see src/lib/holding-groups.ts). Null is largest value first. */
  holdingsSort: text('holdings_sort'),
  /** Features this person turned on in Settings → Features (keys from src/lib/features.ts). */
  enabledFeatures: text('enabled_features').array().notNull().default([]),
  /** Features this person turned off. A feature in neither list follows its `defaultOn`. */
  disabledFeatures: text('disabled_features').array().notNull().default([]),
  /** Color theme from Settings → Features (keys in src/lib/themes.ts). Null is the default teal. */
  colorTheme: text('color_theme'),
  /** Also color the app icon (browser tab, home screen) with the color theme. */
  themeAppIcon: boolean('theme_app_icon').notNull().default(false),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

/**
 * A predicted transaction you said will no longer happen (a cancelled subscription, a paid-off bill).
 * The key names the series: "out:netflix" for a merchant, "mortgage:12" for a mortgage. If a new
 * transaction of that series shows up after you stopped it, predictions resume on their own.
 */
export const stoppedPredictions = pgTable('stopped_predictions', {
  key: text('key').primaryKey(),
  /** What it was called when you stopped it, to show in the list. */
  label: text('label').notNull(),
  amountCents: cents('amount_cents').notNull(),
  /** The day you stopped it, in the household's time zone. */
  stoppedOn: date('stopped_on', { mode: 'string' }).notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

/**
 * A bill or income you expect, added by hand on Upcoming (QA 2026-12-17 #20): once, or on the same
 * day every month. It is listed and totalled through `upcomingPredictions` like the predicted ones.
 * Deleting sets `deleted_at`, so Undo can bring it back.
 */
export const expectedItems = pgTable('expected_items', {
  id: serial('id').primaryKey(),
  label: text('label').notNull(),
  /** Negative is a bill (money out), positive is money coming in, like transactions. */
  amountCents: cents('amount_cents').notNull(),
  /** The day it is due; for a monthly one, the first time. */
  date: date('date', { mode: 'string' }).notNull(),
  repeat: text('repeat', { enum: ['none', 'monthly'] }).notNull().default('none'),
  createdBy: text('created_by').references(() => user.id, { onDelete: 'set null' }),
  deletedAt: timestamp('deleted_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

/**
 * One expected payment marked "Paid" or "Received" on Upcoming (QA 2026-12-17 #20), so it leaves
 * the list and its totals; the rest of the series is still expected. Keyed by the series
 * (`Prediction.key`) and the day it was due. Undo deletes the row.
 */
export const paidPredictions = pgTable(
  'paid_predictions',
  {
    key: text('key').notNull(),
    /** The day it was due (its scheduled date, even when shown as overdue on a later day). */
    dueOn: date('due_on', { mode: 'string' }).notNull(),
    label: text('label').notNull(),
    amountCents: cents('amount_cents').notNull(),
    /** The day it was marked, in the household's time zone. */
    paidOn: date('paid_on', { mode: 'string' }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.key, t.dueOn] })],
);

/** Every notification Tally sent someone, for the in-app list (read or not). */
export const notifications = pgTable(
  'notifications',
  {
    id: serial('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    title: text('title').notNull(),
    body: text('body').notNull(),
    url: text('url').notNull(),
    tag: text('tag'),
    readAt: timestamp('read_at', { withTimezone: true }),
    /** Deleted from the list (kept, so Undo can bring it back and a tagged notice isn't sent again). */
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('notifications_user').on(t.userId, t.createdAt)],
);

/** One browser or phone that agreed to receive notifications. */
export const pushSubscriptions = pgTable('push_subscriptions', {
  id: serial('id').primaryKey(),
  userId: text('user_id')
    .notNull()
    .references(() => user.id, { onDelete: 'cascade' }),
  endpoint: text('endpoint').notNull().unique(),
  p256dh: text('p256dh').notNull(),
  auth: text('auth').notNull(),
  deviceLabel: text('device_label'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

/**
 * A mortgage or other loan you enter yourself instead of connecting. The balance follows the
 * payment schedule between the statement balances you type in.
 */
export const loanDetails = pgTable('loan_details', {
  accountId: integer('account_id')
    .primaryKey()
    .references(() => accounts.id, { onDelete: 'cascade' }),
  lender: text('lender'),
  /** Annual interest rate in percent, e.g. 6.125. */
  ratePercent: doublePrecision('rate_percent').notNull(),
  /** Principal and interest per month. */
  paymentCents: cents('payment_cents').notNull(),
  /** Taxes and insurance collected with the payment, if any. */
  escrowCents: cents('escrow_cents').notNull().default(0),
  /** Day of the month the payment is due (1–28). */
  paymentDay: integer('payment_day').notNull().default(1),
  /** The balance you entered, and the date it was true (the end of that day). */
  statementBalanceCents: cents('statement_balance_cents').notNull(),
  statementDate: date('statement_date', { mode: 'string' }).notNull(),
  /** The Business investment property it pays for; null for your own home. */
  propertyId: integer('property_id').references(() => categories.id, { onDelete: 'set null' }),
  /** The home this mortgage is on (a real estate account holding its value). */
  homeAccountId: integer('home_account_id').references(() => accounts.id, { onDelete: 'set null' }),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

/**
 * A home's value for net worth: an estimate from RentCast for its address, refreshed monthly, and
 * an optional value you enter, which wins while it is set.
 */
export const homeDetails = pgTable('home_details', {
  accountId: integer('account_id')
    .primaryKey()
    .references(() => accounts.id, { onDelete: 'cascade' }),
  address: text('address'),
  estimateCents: cents('estimate_cents'),
  estimateLowCents: cents('estimate_low_cents'),
  estimateHighCents: cents('estimate_high_cents'),
  /** The address the estimate is for; a different address means it must be fetched again. */
  estimateAddress: text('estimate_address'),
  estimatedAt: timestamp('estimated_at', { withTimezone: true }),
  estimateError: text('estimate_error'),
  lastAttemptAt: timestamp('last_attempt_at', { withTimezone: true }),
  manualValueCents: cents('manual_value_cents'),
  manualDate: date('manual_date', { mode: 'string' }),
  /** The county's assessed value (public tax record), from RentCast's property records. */
  countyValueCents: cents('county_value_cents'),
  countyYear: integer('county_year'),
  countyAddress: text('county_address'),
  countyFetchedAt: timestamp('county_fetched_at', { withTimezone: true }),
  countyError: text('county_error'),
  /** Which value counts in net worth: your own, RentCast's estimate, or the county's. */
  valueSource: text('value_source', { enum: ['manual', 'rentcast', 'county'] }).notNull().default('rentcast'),
  /** RentCast's long-term rent estimate per month. */
  rentCents: cents('rent_cents'),
  rentLowCents: cents('rent_low_cents'),
  rentHighCents: cents('rent_high_cents'),
  rentAddress: text('rent_address'),
  rentFetchedAt: timestamp('rent_fetched_at', { withTimezone: true }),
  rentError: text('rent_error'),
});

/** Every request sent to RentCast, so Tally stays inside the free 50 a month. */
export const rentcastRequests = pgTable('rentcast_requests', {
  id: serial('id').primaryKey(),
  kind: text('kind', { enum: ['value', 'rent', 'record'] }).notNull(),
  at: timestamp('at', { withTimezone: true }).notNull().defaultNow(),
});

/** Problems worth keeping beyond the server's short log, such as a bank connection that failed. */
export const appEvents = pgTable('app_events', {
  id: serial('id').primaryKey(),
  kind: text('kind').notNull(),
  message: text('message').notNull(),
  details: text('details'),
  /** Dismissed from Settings → Recent problems (kept for Undo). */
  dismissedAt: timestamp('dismissed_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

/** Daily closing prices (adjusted for dividends and splits), for benchmarks and your holdings. */
export const priceHistory = pgTable(
  'price_history',
  {
    symbol: text('symbol').notNull(),
    date: date('date', { mode: 'string' }).notNull(),
    close: doublePrecision('close').notNull(),
  },
  (t) => [primaryKey({ columns: [t.symbol, t.date] })],
);

/** When each symbol's prices were last fetched, so each is asked for at most about once a day. */
export const priceFetches = pgTable('price_fetches', {
  symbol: text('symbol').primaryKey(),
  fetchedAt: timestamp('fetched_at', { withTimezone: true }).notNull(),
  error: text('error'),
});

/** Your saved forecast settings and life events (one plan for the household). */
export const forecastPlans = pgTable('forecast_plans', {
  id: serial('id').primaryKey(),
  plan: jsonb('plan').notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

/** Saved AI suggestions. One row per call to the model, so it doubles as the daily usage count. */
export const aiSuggestions = pgTable(
  'ai_suggestions',
  {
    id: serial('id').primaryKey(),
    /** What the suggestions are about, e.g. "fixed:2026-11". */
    topic: text('topic').notNull(),
    /** Hash of exactly what was sent, so unchanged numbers reuse the saved answer. */
    fingerprint: text('fingerprint').notNull(),
    content: text('content').notNull(),
    model: text('model').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('ai_suggestions_lookup').on(t.topic, t.fingerprint), index('ai_suggestions_created').on(t.createdAt)],
);

/**
 * A Gemini answer being written in the background (bug #21). Gemini can take minutes, so the page
 * doesn't wait: the answer is saved in `ai_suggestions` when it comes back and the person who asked
 * is notified. One row per request; the latest row for a topic is its state.
 */
export const aiRequests = pgTable(
  'ai_requests',
  {
    id: serial('id').primaryKey(),
    /** Same topic as the answer in ai_suggestions, e.g. "news:2026-12-02" or "cashflow:2026-11". */
    topic: text('topic').notNull(),
    /** Who to notify when it finishes; null for background work nobody asked for (the daily joke). */
    userId: text('user_id').references(() => user.id, { onDelete: 'cascade' }),
    status: text('status', { enum: ['running', 'done', 'failed'] }).notNull().default('running'),
    /** Why it failed, as shown to the person. Never the prompt or the key. */
    error: text('error'),
    startedAt: timestamp('started_at', { withTimezone: true }).notNull().defaultNow(),
    finishedAt: timestamp('finished_at', { withTimezone: true }),
  },
  (t) => [index('ai_requests_topic').on(t.topic, t.startedAt)],
);

export const INCOME_FREQUENCIES = ['weekly', 'biweekly', 'semimonthly', 'monthly', 'quarterly', 'yearly'] as const;
export type IncomeFrequency = (typeof INCOME_FREQUENCIES)[number];

/**
 * Income you enter by hand, such as a paycheck deposited at a bank Tally can't connect. While it's
 * on and not expired, each scheduled deposit counts in Cash flow, unless a matching deposit already
 * shows up in your connected accounts.
 */
export const incomeSources = pgTable('income_sources', {
  id: serial('id').primaryKey(),
  /** "My paycheck", "Husband's paycheck". */
  name: text('name').notNull(),
  /** Each deposit, after taxes: what lands in the bank. */
  amountCents: cents('amount_cents').notNull(),
  frequency: text('frequency', { enum: INCOME_FREQUENCIES }).notNull(),
  /** The first deposit. Later ones follow the frequency from this date. */
  startDate: date('start_date', { mode: 'string' }).notNull(),
  /** The last day it counts; null means it never expires. */
  endDate: date('end_date', { mode: 'string' }),
  /** Which income category it counts under (Paycheck by default). */
  categoryId: integer('category_id').references(() => categories.id, { onDelete: 'set null' }),
  enabled: boolean('enabled').notNull().default(true),
  /** When and by whom it was last turned on or off (only the on/off switches set these). */
  enabledChangedAt: timestamp('enabled_changed_at', { withTimezone: true }),
  enabledChangedBy: text('enabled_changed_by').references(() => user.id, { onDelete: 'set null' }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export const BUG_STATUSES = ['new', 'wip', 'fixed'] as const;
export type BugStatus = (typeof BUG_STATUSES)[number];

/** A bug someone reported from inside Tally, with optional screenshots. */
export const bugReports = pgTable(
  'bug_reports',
  {
    id: serial('id').primaryKey(),
    reporterId: text('reporter_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    description: text('description').notNull(),
    /** The page it was reported from, such as /transactions?period=last7. */
    page: text('page'),
    /** Legacy first screenshot, kept for reports filed before multiple images were allowed. */
    imageData: text('image_data'),
    imageType: text('image_type'),
    status: text('status', { enum: BUG_STATUSES }).notNull().default('new'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('bug_reports_created').on(t.createdAt)],
);

/** Screenshots and photos on a bug report, in the order they were added. Signed-in users only. */
export const bugReportImages = pgTable(
  'bug_report_images',
  {
    id: serial('id').primaryKey(),
    bugId: integer('bug_id')
      .notNull()
      .references(() => bugReports.id, { onDelete: 'cascade' }),
    /** Resized in the browser, as base64. */
    data: text('data').notNull(),
    type: text('type').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('bug_report_images_bug').on(t.bugId, t.id)],
);

/** Notes on a bug report, such as how it was fixed. The only way to add to a Fixed report. */
export const bugComments = pgTable(
  'bug_comments',
  {
    id: serial('id').primaryKey(),
    bugId: integer('bug_id')
      .notNull()
      .references(() => bugReports.id, { onDelete: 'cascade' }),
    authorId: text('author_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    body: text('body').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('bug_comments_bug').on(t.bugId, t.createdAt)],
);

/**
 * A holding you enter for an account whose brokerage doesn't send them through Plaid (many 401(k)
 * funds, for example). It's a share of the account, so its value follows the account's balance.
 * Shown only while Plaid reports no holdings for that account.
 */
export const manualHoldings = pgTable('manual_holdings', {
  id: serial('id').primaryKey(),
  accountId: integer('account_id')
    .notNull()
    .references(() => accounts.id, { onDelete: 'cascade' }),
  name: text('name').notNull(),
  ticker: text('ticker'),
  /** Plaid's security types: 'mutual fund', 'etf', 'equity', 'fixed income', 'cash', or null for other. */
  type: text('type'),
  /** Percent of the account's balance, 0–100. */
  percent: doublePrecision('percent').notNull(),
  /** Shares, if you know them; the price is worked out from the value. */
  shares: doublePrecision('shares'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

/** A Reports view you saved: its tab, dates, chart, grouping and filters, as the page's query string. */
export const savedReports = pgTable('saved_reports', {
  id: serial('id').primaryKey(),
  name: text('name').notNull(),
  query: text('query').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

/** Tickers each person follows on Home's Investment watch without owning them. */
export const watchlist = pgTable(
  'watchlist',
  {
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    /** Yahoo's symbol, for example AAPL, BRK-B or BTC-USD. */
    symbol: text('symbol').notNull(),
    name: text('name'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.symbol] })],
);

export const WATCH_LISTS = ['holdings', 'watchlist'] as const;
export type WatchList = (typeof WATCH_LISTS)[number];

/** The order each person put tickers in on Investment watch. Tickers without a row follow, in the default order. */
export const watchOrder = pgTable(
  'watch_order',
  {
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    list: text('list', { enum: WATCH_LISTS }).notNull(),
    symbol: text('symbol').notNull(),
    position: integer('position').notNull(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.list, t.symbol] })],
);

/**
 * What Tally read from each statement file it imported, kept as JSON for reference. The file itself
 * (PDF, CSV or QFX) is never stored: it is read once on the server and dropped.
 */
export const statementImports = pgTable(
  'statement_imports',
  {
    id: serial('id').primaryKey(),
    accountId: integer('account_id')
      .notNull()
      .references(() => accounts.id, { onDelete: 'cascade' }),
    fileName: text('file_name').notNull(),
    format: text('format', { enum: ['csv', 'ofx', 'pdf'] }).notNull(),
    periodFrom: date('period_from', { mode: 'string' }),
    periodTo: date('period_to', { mode: 'string' }),
    /** The extracted statement: rows, balance, and which way the file wrote purchases. */
    data: jsonb('data').notNull(),
    /** Rows this import added to Transactions. */
    added: integer('added').notNull().default(0),
    userId: text('user_id').references(() => user.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('statement_imports_account').on(t.accountId, t.createdAt)],
);

/* ---------- Receipts (bug #17) ---------- */

/**
 * A receipt you scanned or uploaded: what Tally read from it. The photo or PDF itself is never
 * stored. When it is matched to a transaction, its items split that transaction across categories
 * (transaction_splits).
 */
export const receipts = pgTable(
  'receipts',
  {
    id: serial('id').primaryKey(),
    /** The card or bank transaction this receipt is for; null until matched (or after Plaid replaced it). */
    transactionId: integer('transaction_id').references(() => transactions.id, { onDelete: 'set null' }),
    merchant: text('merchant'),
    date: date('date', { mode: 'string' }),
    /** What the receipt says was paid, positive. */
    totalCents: cents('total_cents').notNull(),
    taxCents: cents('tax_cents').notNull().default(0),
    /** How it was read: Gemini from the photo, text read in the browser, a PDF's text, or typed in. */
    readBy: text('read_by', { enum: ['gemini', 'ocr', 'pdf', 'manual'] }).notNull(),
    fileName: text('file_name'),
    /** The text read from the receipt, for checking later. */
    rawText: text('raw_text'),
    userId: text('user_id').references(() => user.id, { onDelete: 'set null' }),
    /**
     * Tally finding the charge by itself (bug #23): 'looking' while it checks after each refresh,
     * until `lookUntil`; 'not_found' when it gave up; 'matched' once linked. Null when you unlinked
     * it yourself (Tally then leaves it alone).
     */
    matchStatus: text('match_status', { enum: ['looking', 'matched', 'not_found'] }),
    lookUntil: timestamp('look_until', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('receipts_transaction').on(t.transactionId), index('receipts_match_status').on(t.matchStatus)],
);

/** One line on a receipt, with the category you (or Tally) chose for it. */
export const receiptItems = pgTable(
  'receipt_items',
  {
    id: serial('id').primaryKey(),
    receiptId: integer('receipt_id')
      .notNull()
      .references(() => receipts.id, { onDelete: 'cascade' }),
    description: text('description').notNull(),
    /** Positive for something bought, negative for a discount or coupon. */
    amountCents: cents('amount_cents').notNull(),
    categoryId: integer('category_id').references(() => categories.id, { onDelete: 'set null' }),
    sortOrder: integer('sort_order').notNull().default(0),
  },
  (t) => [index('receipt_items_receipt').on(t.receiptId)],
);

/**
 * One transaction's money divided between categories, for example a Target run that was part
 * groceries and part shopping. The parts add up to the transaction's amount (same sign). Every
 * report counts the parts instead of the transaction's own category.
 */
export const transactionSplits = pgTable(
  'transaction_splits',
  {
    id: serial('id').primaryKey(),
    transactionId: integer('transaction_id')
      .notNull()
      .references(() => transactions.id, { onDelete: 'cascade' }),
    categoryId: integer('category_id').references(() => categories.id, { onDelete: 'set null' }),
    /** Same sign as the transaction: negative is money out. */
    amountCents: cents('amount_cents').notNull(),
    receiptId: integer('receipt_id').references(() => receipts.id, { onDelete: 'cascade' }),
  },
  (t) => [index('transaction_splits_transaction').on(t.transactionId)],
);

export const ASSISTANT_STATUSES = ['proposed', 'confirmed', 'cancelled', 'undone', 'reply'] as const;
export type AssistantStatus = (typeof ASSISTANT_STATUSES)[number];

/**
 * One action Ask Tally offered: what the person typed, what was understood, and what happened. A
 * change is made only when its card is confirmed; `undo` keeps what it replaced so Undo can put
 * it back. One sentence can give up to three rows (one per card).
 */
export const assistantRequests = pgTable(
  'assistant_requests',
  {
    id: serial('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    /** What the person typed. */
    text: text('text').notNull(),
    /** Who read it: 'gemini' (counts toward the daily limit) or 'built-in'. */
    via: text('via', { enum: ['gemini', 'built-in'] }).notNull(),
    tool: text('tool').notNull(),
    /** What was understood (src/lib/assistant/draft.ts), before any lookup. */
    draft: jsonb('draft').notNull(),
    status: text('status', { enum: ASSISTANT_STATUSES }).notNull().default('proposed'),
    /** What the change replaced, for Undo; null until confirmed or when it can't be undone. */
    undo: jsonb('undo'),
    /** What the card said once done, such as "Added income of $400.00 on Nov 20, 2026". */
    result: text('result'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    doneAt: timestamp('done_at', { withTimezone: true }),
  },
  (t) => [index('assistant_requests_user').on(t.userId, t.createdAt)],
);

/**
 * Card perks that leave no transaction (lounge access, Apple TV, DashPass): whether the household
 * uses them, so Card fees vs. benefits can count their value (bug #34). One row per card and perk.
 */
export const cardPerks = pgTable(
  'card_perks',
  {
    accountId: integer('account_id')
      .notNull()
      .references(() => accounts.id, { onDelete: 'cascade' }),
    /** The benefit's key in the card's catalog entry. */
    benefitKey: text('benefit_key').notNull(),
    using: boolean('using').notNull(),
    updatedBy: text('updated_by').references(() => user.id, { onDelete: 'set null' }),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.accountId, t.benefitKey] })],
);

/**
 * This Tally's own copy of a card's benefits (Card fees vs. benefits): saved when someone edits a
 * card, approves a Gemini lookup or re-check, or a re-check confirms nothing changed. It wins over
 * the list Tally ships with (`CARD_PRODUCTS`), so benefits stay current without a code update.
 */
export const cardProducts = pgTable('card_products', {
  key: text('key').primaryKey(),
  /** `CardProductData` (src/lib/card-product-data.ts), checked with `cardProductSchema` before saving. */
  data: jsonb('data').notNull(),
  source: text('source', { enum: ['edited', 'lookup', 'recheck'] }).notNull(),
  updatedBy: text('updated_by').references(() => user.id, { onDelete: 'set null' }),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

/**
 * What Gemini found when it looked a card up or re-checked one, waiting for someone to apply or
 * dismiss it. Nothing reaches `card_products` until a person applies it.
 */
export const cardProductUpdates = pgTable(
  'card_product_updates',
  {
    id: serial('id').primaryKey(),
    productKey: text('product_key').notNull(),
    /** The card it was looked up for: applying a new card's lookup makes it that card's product. */
    accountId: integer('account_id').references(() => accounts.id, { onDelete: 'set null' }),
    kind: text('kind', { enum: ['lookup', 'recheck'] }).notNull(),
    status: text('status', { enum: ['pending', 'applied', 'dismissed'] }).notNull().default('pending'),
    /** The whole card as Gemini found it (`CardProductData`). */
    data: jsonb('data').notNull(),
    /** Web pages Gemini's search used: { title, url }[]. */
    sources: jsonb('sources').notNull(),
    /** What Gemini couldn't confirm, in its words. */
    notes: jsonb('notes').notNull(),
    /** False when Gemini's web search was refused and it answered from what it already knew. */
    searched: boolean('searched').notNull().default(true),
    createdBy: text('created_by').references(() => user.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    decidedBy: text('decided_by').references(() => user.id, { onDelete: 'set null' }),
    decidedAt: timestamp('decided_at', { withTimezone: true }),
  },
  (t) => [index('card_product_updates_pending').on(t.status, t.productKey)],
);

/** The shared card list as last downloaded (`src/server/shared-cards.ts`): one row per card. */
export const sharedCardProducts = pgTable('shared_card_products', {
  key: text('key').primaryKey(),
  /** `CardProductData`, checked by `cardProductSchema` when it was downloaded. */
  data: jsonb('data').notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

/** Where the shared card list comes from and how the last download went (one row, id 1). */
export const sharedCardFeed = pgTable('shared_card_feed', {
  id: integer('id').primaryKey().default(1),
  repo: text('repo').notNull(),
  /** GitHub's ETag, so an unchanged file costs nothing to check. */
  etag: text('etag'),
  /** The file's own date (`updatedOn`). */
  updatedOn: text('updated_on'),
  cardCount: integer('card_count').notNull().default(0),
  /** Cards in the file that didn't pass Tally's checks, with why. */
  skipped: jsonb('skipped').notNull().default([]),
  /** The last try, worked or not. */
  checkedAt: timestamp('checked_at', { withTimezone: true }).notNull().defaultNow(),
  /** Why the last try failed (the list kept is the one before). */
  error: text('error'),
});

/**
 * Tally agent chats (Settings → Features → Tally agent, bug #35). One person's conversation with the
 * agent, kept so it carries on between phone and laptop. "New chat" starts another row.
 */
export const agentChats = pgTable(
  'agent_chats',
  {
    id: serial('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('agent_chats_user').on(t.userId, t.updatedAt)],
);

/**
 * One message in an agent chat. A question (role 'user') or an answer (role 'agent'): the answer's
 * text, the steps it took, the page pieces it showed (`panels`, src/lib/agent/panels.ts) and the
 * Ask Tally cards it offered (`cardIds`, rows of assistant_requests). `via` 'gemini' counts toward
 * the daily limit.
 */
export const agentMessages = pgTable(
  'agent_messages',
  {
    id: serial('id').primaryKey(),
    chatId: integer('chat_id')
      .notNull()
      .references(() => agentChats.id, { onDelete: 'cascade' }),
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    role: text('role', { enum: ['user', 'agent'] }).notNull(),
    text: text('text').notNull(),
    via: text('via', { enum: ['gemini', 'built-in'] }),
    steps: jsonb('steps'),
    panels: jsonb('panels'),
    cardIds: jsonb('card_ids'),
    failed: boolean('failed').notNull().default(false),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('agent_messages_chat').on(t.chatId, t.id), index('agent_messages_user').on(t.userId, t.createdAt)],
);

/**
 * Settings for a copy made with the installer (bug #34), entered on its Setup and Getting started
 * pages instead of in Vercel: app name, household emails, time zone, Plaid / Gemini / Google keys,
 * notification keys, icon, and which setup steps are done. `secret` values are encrypted
 * (src/server/crypto.ts). A value set in the environment always wins over one here.
 */
export const appConfig = pgTable('app_config', {
  key: text('key').primaryKey(),
  value: text('value').notNull(),
  secret: boolean('secret').notNull().default(false),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});
