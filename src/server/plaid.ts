import { appName } from '@/lib/app-name';
import {
  Configuration,
  CountryCode,
  PlaidApi,
  PlaidEnvironments,
  Products,
  type LinkTokenCreateRequest,
} from 'plaid/legacy';

export type ConnectionKind = 'banking' | 'investments';

export type PlaidAccount = {
  account_id: string;
  name: string;
  official_name: string | null;
  mask: string | null;
  type: string;
  subtype: string | null;
  balances: {
    current: number | null;
    available: number | null;
    limit: number | null;
    iso_currency_code: string | null;
  };
};

export type PlaidTransaction = {
  transaction_id: string;
  pending_transaction_id: string | null;
  account_id: string;
  amount: number;
  iso_currency_code: string | null;
  date: string;
  name: string;
  merchant_name: string | null;
  pending: boolean;
  personal_finance_category: { primary: string; detailed: string } | null;
};

export type SyncPage = {
  added: PlaidTransaction[];
  modified: PlaidTransaction[];
  removed: { transaction_id: string }[];
  next_cursor: string;
  has_more: boolean;
};

export type PlaidSecurity = {
  security_id: string;
  name: string | null;
  ticker_symbol: string | null;
  type: string | null;
  is_cash_equivalent: boolean | null;
};

export type PlaidHolding = {
  account_id: string;
  security_id: string;
  quantity: number;
  institution_price: number;
  institution_price_as_of: string | null;
  institution_value: number;
  cost_basis: number | null;
  iso_currency_code: string | null;
};

/** The few Plaid calls the app makes. Tests use a fake with the same shape. */
export interface PlaidPort {
  createLinkToken(input: {
    userId: string;
    kind: ConnectionKind;
    accessToken?: string;
    /** E.164. Lets Plaid recognize a returning user and skip its phone screen. */
    phoneNumber?: string | null;
  }): Promise<string>;
  exchange(publicToken: string): Promise<{ accessToken: string; itemId: string }>;
  getAccounts(accessToken: string): Promise<{ accounts: PlaidAccount[]; institutionId: string | null }>;
  institutionName(institutionId: string): Promise<string | null>;
  syncTransactions(accessToken: string, cursor: string | null): Promise<SyncPage>;
  getHoldings(accessToken: string): Promise<{
    accounts: PlaidAccount[];
    holdings: PlaidHolding[];
    securities: PlaidSecurity[];
  }>;
  removeItem(accessToken: string): Promise<void>;
  /** The webhook URL Plaid calls for this connection, or null. */
  getWebhook(accessToken: string): Promise<string | null>;
  setWebhook(accessToken: string, url: string): Promise<void>;
  /** Plaid's public key (a JWK) for checking a webhook's signature. */
  webhookKey(keyId: string): Promise<PlaidWebhookKey>;
}

export type PlaidWebhookKey = JsonWebKey & { expired_at?: number | null };

export class PlaidFailure extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.name = 'PlaidFailure';
    this.code = code;
  }
}

/** Reads a setting without stray spaces or line breaks, which pasting into a dashboard can add. */
const setting = (name: string): string => (process.env[name] ?? '').replace(/\s+/g, '');

export const plaidConfigured = (): boolean =>
  Boolean(setting('PLAID_CLIENT_ID') && setting('PLAID_SECRET'));

/**
 * Where Plaid tells Tally that a bank or brokerage has new data, so Tally refreshes right away
 * instead of waiting for the daily job. PLAID_WEBHOOK_URL overrides; otherwise it is the app's
 * own https address. Null on localhost, which Plaid can't reach.
 */
export function plaidWebhookUrl(): string | null {
  const explicit = setting('PLAID_WEBHOOK_URL');
  if (explicit) return explicit;
  const base = setting('BETTER_AUTH_URL');
  if (!base.startsWith('https://')) return null;
  return new URL('/api/plaid/webhook', base).toString();
}

function failure(error: unknown): PlaidFailure {
  const data = (error as { response?: { data?: Record<string, unknown> } }).response?.data;
  if (data && typeof data.error_code === 'string') {
    const shown =
      (typeof data.display_message === 'string' && data.display_message) ||
      (typeof data.error_message === 'string' && data.error_message) ||
      data.error_code;
    return new PlaidFailure(data.error_code, shown);
  }
  return new PlaidFailure('NETWORK', 'Could not reach Plaid. Try again in a moment.');
}

async function call<T>(run: () => Promise<{ data: T }>): Promise<T> {
  try {
    return (await run()).data;
  } catch (error) {
    throw failure(error);
  }
}

export function realPlaid(): PlaidPort {
  const env = setting('PLAID_ENV') === 'production' ? 'production' : 'sandbox';
  const api = new PlaidApi(
    new Configuration({
      basePath: PlaidEnvironments[env],
      baseOptions: {
        headers: {
          'PLAID-CLIENT-ID': setting('PLAID_CLIENT_ID'),
          'PLAID-SECRET': setting('PLAID_SECRET'),
        },
        timeout: 60_000,
      },
    }),
  );
  return {
    async createLinkToken({ userId, kind, accessToken, phoneNumber }) {
      const request: LinkTokenCreateRequest = {
        client_name: appName(),
        language: 'en',
        country_codes: [CountryCode.Us],
        user: { client_user_id: userId, ...(phoneNumber ? { phone_number: phoneNumber } : {}) },
      };
      // Banks like Chase sign you in on their own site. On a phone they send you back here.
      const redirect = setting('PLAID_REDIRECT_URI');
      if (redirect) request.redirect_uri = redirect;
      const webhook = plaidWebhookUrl();
      if (webhook) request.webhook = webhook;
      if (accessToken) {
        request.access_token = accessToken;
        // Lets you change which accounts (and, at banks like Fidelity, which data) you share.
        request.update = { account_selection_enabled: true };
      } else if (kind === 'investments') {
        request.products = [Products.Investments];
      } else {
        request.products = [Products.Transactions];
        request.transactions = { days_requested: 730 };
      }
      const data = await call(() => api.linkTokenCreate(request));
      return data.link_token;
    },
    async exchange(publicToken) {
      const data = await call(() => api.itemPublicTokenExchange({ public_token: publicToken }));
      return { accessToken: data.access_token, itemId: data.item_id };
    },
    async getAccounts(accessToken) {
      const data = await call(() => api.accountsGet({ access_token: accessToken }));
      return {
        accounts: data.accounts as unknown as PlaidAccount[],
        institutionId: data.item.institution_id ?? null,
      };
    },
    async institutionName(institutionId) {
      try {
        const data = await call(() =>
          api.institutionsGetById({
            institution_id: institutionId,
            country_codes: [CountryCode.Us],
          }),
        );
        return data.institution.name;
      } catch {
        return null;
      }
    },
    async syncTransactions(accessToken, cursor) {
      const data = await call(() =>
        api.transactionsSync({
          access_token: accessToken,
          count: 500,
          ...(cursor ? { cursor } : {}),
        }),
      );
      return data as unknown as SyncPage;
    },
    async getHoldings(accessToken) {
      const data = await call(() => api.investmentsHoldingsGet({ access_token: accessToken }));
      return data as unknown as {
        accounts: PlaidAccount[];
        holdings: PlaidHolding[];
        securities: PlaidSecurity[];
      };
    },
    async removeItem(accessToken) {
      await call(() => api.itemRemove({ access_token: accessToken }));
    },
    async getWebhook(accessToken) {
      const data = await call(() => api.itemGet({ access_token: accessToken }));
      return data.item.webhook ?? null;
    },
    async setWebhook(accessToken, url) {
      await call(() => api.itemWebhookUpdate({ access_token: accessToken, webhook: url }));
    },
    async webhookKey(keyId) {
      const data = await call(() => api.webhookVerificationKeyGet({ key_id: keyId }));
      return data.key as unknown as PlaidWebhookKey;
    },
  };
}
