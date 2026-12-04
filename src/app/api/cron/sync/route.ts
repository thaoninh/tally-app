import { getDb } from '@/db';
import { isSelfHosted } from '@/server/setup-key';
import { claimDailyRun } from '@/server/self-host';
import { refreshHomeValues } from '@/server/homes';
import { refreshManualLoans } from '@/server/loans';
import { plaidConfigured, plaidWebhookUrl } from '@/server/plaid';
import { ensureWebhooks } from '@/server/plaid-webhook';
import { getPlaid } from '@/server/plaid-instance';
import { isWeekAheadDay, notifyWeekAhead, syncAllAndNotify } from '@/server/notify';
import { notifyCardWarnings, recheckCards } from '@/server/card-review';
import { geminiConfigured } from '@/server/ai';
import { realCardResearch } from '@/server/card-research';
import { refreshSharedCards } from '@/server/shared-cards';
import { todayIso } from '@/lib/format';
import { listHoldings } from '@/server/data';
import { BENCHMARKS, priceSymbol, refreshPrices } from '@/server/prices';

export const maxDuration = 300;

/** Called once a day by Vercel Cron (see vercel.json) so the data is fresh when you open the app. */
export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET;
  if (secret) {
    if (request.headers.get('authorization') !== `Bearer ${secret}`) {
      return Response.json({ error: 'unauthorized' }, { status: 401 });
    }
  } else if (!isSelfHosted() || !(await claimDailyRun(await getDb()))) {
    // An installer copy has no CRON_SECRET (one less thing to paste), so anyone could call this:
    // it runs at most once in 20 hours, which is all the daily job needs.
    return Response.json({ error: isSelfHosted() ? 'already ran today' : 'unauthorized' }, { status: isSelfHosted() ? 429 : 401 });
  }
  await refreshManualLoans(await getDb());
  // Home values: a RentCast estimate per home at most once a month.
  await refreshHomeValues(await getDb()).catch((error) => console.error('Home values failed', error));
  const results = plaidConfigured() ? await syncAllAndNotify(await getDb(), getPlaid()) : [];
  // Sundays: the transactions expected in the coming week, after the refresh so it knows the latest.
  const today = todayIso();
  if (isWeekAheadDay(today)) await notifyWeekAhead(await getDb(), today).catch((error) => console.error('Week ahead failed', error));
  // The shared card list (benefits kept current by its maintainer), before anything reads the cards.
  console.log('Shared card list:', await refreshSharedCards(await getDb(), { today }));
  // Card benefits about to end or reset, the next annual fee, perks to turn on (once per stage).
  await notifyCardWarnings(await getDb(), today).catch((error) => console.error('Card warnings failed', error));
  // One card in use a day, once a month each: Gemini looks it up again; changes wait to be applied.
  console.log('Card re-check:', await recheckCards(await getDb(), geminiConfigured() ? realCardResearch() : null, today));
  if (!plaidConfigured()) return Response.json({ results: [] });
  // Connections made before webhooks existed: point them at /api/plaid/webhook (no-op once done).
  await ensureWebhooks(await getDb(), getPlaid(), plaidWebhookUrl()).catch((error) => console.error('Webhooks failed', error));
  // Daily prices for the benchmarks and your holdings, so Investments opens without waiting.
  const held = (await listHoldings(await getDb())).map((h) => priceSymbol(h.ticker, h.type, h.isCash));
  await refreshPrices(await getDb(), [...BENCHMARKS.map((b) => b.symbol), ...held.filter((s): s is string => s !== null)]).catch(
    (error) => console.error('Prices failed', error),
  );
  return Response.json({
    results: results.map((r) => ({ institution: r.institution, ok: r.ok, added: r.added })),
  });
}
