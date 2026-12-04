import type {
  PlaidAccount,
  PlaidHolding,
  PlaidPort,
  PlaidSecurity,
  PlaidTransaction,
  PlaidWebhookKey,
} from './plaid';
import { PlaidFailure } from './plaid';

type Event =
  | { kind: 'added' | 'modified'; transaction: PlaidTransaction }
  | { kind: 'removed'; id: string };

export const tx = (
  fields: Partial<PlaidTransaction> &
    Pick<PlaidTransaction, 'transaction_id' | 'amount' | 'date' | 'name'>,
): PlaidTransaction => ({
  pending_transaction_id: null,
  account_id: 'acc_checking',
  iso_currency_code: 'USD',
  merchant_name: null,
  pending: false,
  personal_finance_category: null,
  ...fields,
});

const account = (
  account_id: string,
  name: string,
  type: string,
  subtype: string,
  current: number,
  extra: Partial<PlaidAccount['balances']> = {},
): PlaidAccount => ({
  account_id,
  name,
  official_name: null,
  mask: account_id.slice(-4),
  type,
  subtype,
  balances: { current, available: null, limit: null, iso_currency_code: 'USD', ...extra },
});

/** An in-memory Plaid for tests and local demos. Nothing leaves the process. */
export function createFakePlaid() {
  const state = {
    banking: [
      account('acc_checking', 'Everyday Checking', 'depository', 'checking', 5200.25),
      account('acc_card', 'Sapphire Card', 'credit', 'credit card', 812.4, { limit: 15000 }),
    ],
    investing: [
      account('acc_brokerage', 'Individual Brokerage', 'investment', 'brokerage', 21631.9),
      account('acc_ira', 'Roth IRA', 'investment', 'roth', 48000),
    ],
    feed: [] as Event[],
    securities: [
      { security_id: 'sec_vti', name: 'Total Stock Market ETF', ticker_symbol: 'VTI', type: 'etf', is_cash_equivalent: false },
      { security_id: 'sec_aapl', name: 'Apple Inc.', ticker_symbol: 'AAPL', type: 'equity', is_cash_equivalent: false },
      { security_id: 'sec_cash', name: 'Money Market', ticker_symbol: 'SPAXX', type: 'cash', is_cash_equivalent: true },
    ] as PlaidSecurity[],
    holdings: [
      { account_id: 'acc_brokerage', security_id: 'sec_vti', quantity: 50, institution_price: 290, institution_price_as_of: '2026-11-16', institution_value: 14500, cost_basis: 11000, iso_currency_code: 'USD' },
      { account_id: 'acc_brokerage', security_id: 'sec_aapl', quantity: 20, institution_price: 231.5, institution_price_as_of: '2026-11-16', institution_value: 4630, cost_basis: 3000, iso_currency_code: 'USD' },
      { account_id: 'acc_brokerage', security_id: 'sec_cash', quantity: 2501.9, institution_price: 1, institution_price_as_of: '2026-11-16', institution_value: 2501.9, cost_basis: null, iso_currency_code: 'USD' },
      { account_id: 'acc_ira', security_id: 'sec_vti', quantity: 165.5, institution_price: 290, institution_price_as_of: '2026-11-16', institution_value: 47995, cost_basis: 30000, iso_currency_code: 'USD' },
    ] as PlaidHolding[],
    loginRequired: false,
    removed: [] as string[],
    pageSize: 500,
    webhooks: new Map<string, string>(),
    webhookUpdates: 0,
    webhookKeys: new Map<string, PlaidWebhookKey>(),
  };
  const tokens = new Map<string, 'banking' | 'investments'>();
  let next = 0;
  const check = (token: string) => {
    if (!tokens.has(token)) throw new PlaidFailure('INVALID_ACCESS_TOKEN', 'invalid token');
    if (state.loginRequired) throw new PlaidFailure('ITEM_LOGIN_REQUIRED', 'login required');
    return tokens.get(token)!;
  };

  const port: PlaidPort = {
    async createLinkToken() {
      return `link-sandbox-${(next += 1)}`;
    },
    async exchange(publicToken) {
      const kind = publicToken.includes('invest') ? 'investments' : 'banking';
      const accessToken = `access-${kind}-${(next += 1)}`;
      tokens.set(accessToken, kind);
      return { accessToken, itemId: `item-${next}` };
    },
    async getAccounts(token) {
      const kind = check(token);
      return {
        accounts: structuredClone(kind === 'banking' ? state.banking : state.investing),
        institutionId: kind === 'banking' ? 'ins_bank' : 'ins_broker',
      };
    },
    async institutionName(id) {
      return id === 'ins_bank' ? 'Chase' : 'Fidelity';
    },
    async syncTransactions(token, cursor) {
      check(token);
      const start = cursor ? Number(cursor.slice(1)) : 0;
      const events = state.feed.slice(start, start + state.pageSize);
      const end = start + events.length;
      return {
        added: events.flatMap((e) => (e.kind === 'added' ? [structuredClone(e.transaction)] : [])),
        modified: events.flatMap((e) => (e.kind === 'modified' ? [structuredClone(e.transaction)] : [])),
        removed: events.flatMap((e) => (e.kind === 'removed' ? [{ transaction_id: e.id }] : [])),
        next_cursor: `c${end}`,
        has_more: end < state.feed.length,
      };
    },
    async getHoldings(token) {
      check(token);
      return {
        accounts: structuredClone(state.investing),
        holdings: structuredClone(state.holdings),
        securities: structuredClone(state.securities),
      };
    },
    async removeItem(token) {
      state.removed.push(token);
      tokens.delete(token);
    },
    async getWebhook(token) {
      if (!tokens.has(token)) throw new PlaidFailure('INVALID_ACCESS_TOKEN', 'invalid token');
      return state.webhooks.get(token) ?? null;
    },
    async setWebhook(token, url) {
      if (!tokens.has(token)) throw new PlaidFailure('INVALID_ACCESS_TOKEN', 'invalid token');
      state.webhooks.set(token, url);
      state.webhookUpdates += 1;
    },
    async webhookKey(keyId) {
      const key = state.webhookKeys.get(keyId);
      if (!key) throw new PlaidFailure('INVALID_WEBHOOK_VERIFICATION_KEY_ID', 'unknown key');
      return key;
    },
  };
  return {
    port,
    state,
    add: (...list: PlaidTransaction[]) => list.forEach((t) => state.feed.push({ kind: 'added', transaction: t })),
    modify: (t: PlaidTransaction) => state.feed.push({ kind: 'modified', transaction: t }),
    remove: (id: string) => state.feed.push({ kind: 'removed', id }),
  };
}
