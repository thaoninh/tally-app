import { onConfigChange } from './app-config';
import { plaidConfigured, realPlaid, type PlaidPort } from './plaid';

let instance: PlaidPort | null = null;
// New Plaid keys saved on Getting started (installer copies): use them from the next call.
onConfigChange(() => {
  instance = null;
});

export function getPlaid(): PlaidPort {
  if (!plaidConfigured()) {
    throw new Error('Plaid is not set up yet. Paste your Plaid keys on Getting started (or add PLAID_CLIENT_ID and PLAID_SECRET in Vercel).');
  }
  const id = (process.env.PLAID_CLIENT_ID ?? '').replace(/\s+/g, '');
  if (!/^[a-f0-9]{24}$/i.test(id)) {
    throw new Error(
      `The Plaid Client ID saved in Vercel does not look right (${id.length} characters; Plaid's are 24 letters and digits). Copy it again from the Keys section of the Plaid dashboard into PLAID_CLIENT_ID.`,
    );
  }
  const secret = (process.env.PLAID_SECRET ?? '').replace(/\s+/g, '');
  if (!/^[a-f0-9]{30}$/i.test(secret)) {
    throw new Error(
      `The Plaid Secret saved in Vercel does not look right (${secret.length} characters; Plaid's are 30 letters and digits). Copy the Production secret again from the Keys section of the Plaid dashboard into PLAID_SECRET.`,
    );
  }
  instance ??= realPlaid();
  return instance;
}
