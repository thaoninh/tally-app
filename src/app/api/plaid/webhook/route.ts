import { after } from 'next/server';
import { getDb } from '@/db';
import { plaidConfigured } from '@/server/plaid';
import { getPlaid } from '@/server/plaid-instance';
import { handlePlaidWebhook, shouldRefresh, verifyPlaidWebhook, type PlaidWebhook } from '@/server/plaid-webhook';

export const maxDuration = 300;

/**
 * Plaid calls this when a bank or brokerage has new transactions or holdings, so Tally refreshes
 * within minutes instead of waiting for the daily job. Answers at once; the refresh runs after.
 */
export async function POST(request: Request) {
  if (!plaidConfigured()) return Response.json({ error: 'not configured' }, { status: 404 });
  const body = await request.text();
  const plaid = getPlaid();
  if (!(await verifyPlaidWebhook(body, request.headers.get('plaid-verification'), plaid))) {
    return Response.json({ error: 'unauthorized' }, { status: 401 });
  }
  let hook: PlaidWebhook;
  try {
    hook = JSON.parse(body) as PlaidWebhook;
  } catch {
    return Response.json({ error: 'bad body' }, { status: 400 });
  }
  if (shouldRefresh(hook)) {
    after(async () => {
      try {
        await handlePlaidWebhook(await getDb(), plaid, hook);
      } catch (error) {
        console.error('Plaid webhook refresh failed', error);
      }
    });
  }
  return Response.json({ ok: true });
}
