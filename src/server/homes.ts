import { asc, count, eq, gt } from 'drizzle-orm';
import type { Db } from '@/db';
import { accounts, balanceHistory, homeDetails, loanDetails, rentcastRequests } from '@/db/schema';
import { todayIso } from '@/lib/format';
import { recordEvent } from './events';
import { RentCastFailure, rentcastConfigured, realRentCast, type RentCastPort } from './rentcast';

const DAY = 24 * 60 * 60 * 1000;
/** Value and rent estimates are asked for again after this long (monthly). */
const ESTIMATE_EVERY_MS = 30 * DAY;
/** County assessments change once a year; a quarterly look is plenty. */
const COUNTY_EVERY_MS = 90 * DAY;
/** Tapping Refresh asks again at most once a day per home. */
const MANUAL_REFRESH_MS = DAY;

/**
 * RentCast's free plan allows 50 requests a month. Tally stops at 48, counting every request over the
 * last 31 days, so no billing month (whatever day it starts) can go over.
 */
export const RENTCAST_LIMIT = 48;
const WINDOW_MS = 31 * DAY;

export type ValueSource = 'manual' | 'rentcast' | 'county';
export type HomeInput = { address: string | null; manualValueCents: number | null };
type Home = typeof homeDetails.$inferSelect;

const cleanAddress = (a: string | null | undefined) => a?.trim().replace(/\s+/g, ' ') || null;

const valueOf = (h: Pick<Home, 'manualValueCents' | 'estimateCents' | 'countyValueCents'>, source: ValueSource) =>
  source === 'manual' ? h.manualValueCents : source === 'rentcast' ? h.estimateCents : h.countyValueCents;

/**
 * The value used for net worth: the one you chose. If that one is missing (no estimate yet, say),
 * the first that exists of your own value, RentCast's, then the county's.
 */
export function homeValue(h: Pick<Home, 'manualValueCents' | 'estimateCents' | 'countyValueCents' | 'valueSource'>): {
  valueCents: number;
  source: ValueSource | null;
} {
  for (const source of [h.valueSource, 'manual', 'rentcast', 'county'] as const) {
    const v = valueOf(h, source);
    if (v !== null) return { valueCents: v, source };
  }
  return { valueCents: 0, source: null };
}

async function writeValue(db: Db, accountId: number, today = todayIso()) {
  const [h] = await db.select().from(homeDetails).where(eq(homeDetails.accountId, accountId));
  if (!h) return;
  const { valueCents } = homeValue(h);
  await db.update(accounts).set({ balanceCents: valueCents, balanceUpdatedAt: new Date() }).where(eq(accounts.id, accountId));
  if (valueCents > 0) {
    await db
      .insert(balanceHistory)
      .values({ accountId, date: today, balanceCents: valueCents })
      .onConflictDoUpdate({ target: [balanceHistory.accountId, balanceHistory.date], set: { balanceCents: valueCents } });
  }
}

/**
 * Creates, updates or removes the home that a mortgage is on. With neither an address nor a value,
 * the home is removed and the mortgage stands alone. Your own value never replaces the others.
 */
export async function saveHomeForMortgage(db: Db, loanAccountId: number, name: string, input: HomeInput) {
  const address = cleanAddress(input.address);
  const [loan] = await db.select().from(loanDetails).where(eq(loanDetails.accountId, loanAccountId));
  if (!loan) throw new Error('That mortgage no longer exists');
  if (input.manualValueCents !== null && !(input.manualValueCents > 0)) throw new Error('Enter the home value as a dollar amount');

  if (!address && input.manualValueCents === null) {
    if (loan.homeAccountId) await db.delete(accounts).where(eq(accounts.id, loan.homeAccountId));
    return null;
  }

  let homeId = loan.homeAccountId;
  if (!homeId) {
    const [account] = await db
      .insert(accounts)
      .values({ name, type: 'real_estate', subtype: 'home', balanceCents: 0 })
      .returning({ id: accounts.id });
    homeId = account!.id;
    // With only your own value, that's what counts until you pick another.
    await db.insert(homeDetails).values({ accountId: homeId, valueSource: address ? 'rentcast' : 'manual' });
    await db.update(loanDetails).set({ homeAccountId: homeId }).where(eq(loanDetails.accountId, loanAccountId));
  } else {
    await db.update(accounts).set({ name }).where(eq(accounts.id, homeId));
  }
  const [before] = await db.select().from(homeDetails).where(eq(homeDetails.accountId, homeId));
  await db
    .update(homeDetails)
    .set({
      address,
      manualValueCents: input.manualValueCents,
      manualDate: input.manualValueCents === null ? null : before?.manualValueCents === input.manualValueCents ? before.manualDate : todayIso(),
    })
    .where(eq(homeDetails.accountId, homeId));
  await writeValue(db, homeId);
  return homeId;
}

/** Chooses which of the three values counts in net worth for this home. */
export async function setHomeValueSource(db: Db, homeAccountId: number, source: ValueSource) {
  const [h] = await db.select().from(homeDetails).where(eq(homeDetails.accountId, homeAccountId));
  if (!h) throw new Error('That home no longer exists');
  await db.update(homeDetails).set({ valueSource: source }).where(eq(homeDetails.accountId, homeAccountId));
  await writeValue(db, homeAccountId);
}

// ---- The monthly allowance -------------------------------------------------------------------

export async function rentcastUsage(db: Db, now = new Date()) {
  const since = new Date(now.getTime() - WINDOW_MS);
  const recent = await db
    .select({ at: rentcastRequests.at })
    .from(rentcastRequests)
    .where(gt(rentcastRequests.at, since))
    .orderBy(asc(rentcastRequests.at));
  const used = recent.length;
  // When the cap is reached, the next request is allowed once the oldest one leaves the 31 days.
  const freesAt = used >= RENTCAST_LIMIT ? new Date(recent[used - RENTCAST_LIMIT]!.at.getTime() + WINDOW_MS) : null;
  return { used, limit: RENTCAST_LIMIT, left: Math.max(0, RENTCAST_LIMIT - used), freesAt };
}

/** Counts one request against the allowance; false when the allowance is used up. */
async function takeRequest(db: Db, kind: 'value' | 'rent' | 'record', now: Date): Promise<boolean> {
  const since = new Date(now.getTime() - WINDOW_MS);
  const [row] = await db.select({ n: count() }).from(rentcastRequests).where(gt(rentcastRequests.at, since));
  if ((row?.n ?? 0) >= RENTCAST_LIMIT) return false;
  await db.insert(rentcastRequests).values({ kind, at: now });
  return true;
}

// ---- Fetching ---------------------------------------------------------------------------------

type Kind = 'value' | 'rent' | 'county';

/** Due when the address is new, or the last try is old enough. A failed try waits as long as a good one. */
function due(h: Home, kind: Kind, now: Date, force: boolean): boolean {
  if (!h.address) return false;
  const [forAddress, triedAt, every] =
    kind === 'value'
      ? [h.estimateAddress, h.lastAttemptAt, ESTIMATE_EVERY_MS]
      : kind === 'rent'
        ? [h.rentAddress, h.rentFetchedAt, ESTIMATE_EVERY_MS]
        : [h.countyAddress, h.countyFetchedAt, COUNTY_EVERY_MS];
  if (forAddress !== h.address || !triedAt) return true;
  const age = now.getTime() - triedAt.getTime();
  return age >= (force ? MANUAL_REFRESH_MS : every);
}

const failureText = (error: unknown) => (error instanceof RentCastFailure ? error.message : 'RentCast did not answer.');

async function fetchOne(db: Db, rentcast: RentCastPort, h: Home, kind: Kind, now: Date) {
  const address = h.address!;
  const where = eq(homeDetails.accountId, h.accountId);
  try {
    if (kind === 'value') {
      const e = await rentcast.valueEstimate(address);
      await db
        .update(homeDetails)
        .set({ estimateCents: e.valueCents, estimateLowCents: e.lowCents, estimateHighCents: e.highCents, estimatedAt: now, estimateError: null, estimateAddress: address, lastAttemptAt: now })
        .where(where);
    } else if (kind === 'rent') {
      const r = await rentcast.rentEstimate(address);
      await db
        .update(homeDetails)
        .set({ rentCents: r.rentCents, rentLowCents: r.lowCents, rentHighCents: r.highCents, rentError: null, rentAddress: address, rentFetchedAt: now })
        .where(where);
    } else {
      const c = await rentcast.countyValue(address);
      await db
        .update(homeDetails)
        .set({ countyValueCents: c.valueCents, countyYear: c.year, countyError: null, countyAddress: address, countyFetchedAt: now })
        .where(where);
    }
    return null;
  } catch (error) {
    const message = failureText(error);
    console.error(`RentCast ${kind} failed`, error);
    // Remember the address that was tried, so a bad address isn't asked about again every day.
    const changed = kind === 'value' ? h.estimateAddress !== address : kind === 'rent' ? h.rentAddress !== address : h.countyAddress !== address;
    await db
      .update(homeDetails)
      .set(
        kind === 'value'
          ? { estimateError: message, estimateAddress: address, lastAttemptAt: now, ...(changed && { estimateCents: null, estimateLowCents: null, estimateHighCents: null, estimatedAt: null }) }
          : kind === 'rent'
            ? { rentError: message, rentAddress: address, rentFetchedAt: now, ...(changed && { rentCents: null, rentLowCents: null, rentHighCents: null }) }
            : { countyError: message, countyAddress: address, countyFetchedAt: now, ...(changed && { countyValueCents: null, countyYear: null }) },
      )
      .where(where);
    return message;
  }
}

export type EstimateResult = { accountId: number; fetched: Kind[]; error: string | null; limited: boolean };

/**
 * Asks RentCast for the value estimate, rent estimate and county value of homes that need them.
 * Runs daily, but asks only for a new address, monthly for estimates, quarterly for the county,
 * or (with `force`) when you tap Refresh, at most once a day. Never more than 48 requests a month.
 */
export async function refreshHomeValues(
  db: Db,
  options: { only?: number; force?: boolean; rentcast?: RentCastPort; now?: Date } = {},
): Promise<EstimateResult[]> {
  const now = options.now ?? new Date();
  if (!options.rentcast && !rentcastConfigured()) return [];
  const rentcast = options.rentcast ?? realRentCast();
  const homes = (await db.select().from(homeDetails)).filter((h) => options.only === undefined || h.accountId === options.only);
  const results: EstimateResult[] = [];
  let limitHit = false;
  for (const h of homes) {
    const kinds = (['value', 'rent', 'county'] as const).filter((k) => due(h, k, now, options.force === true));
    if (!kinds.length) continue;
    const result: EstimateResult = { accountId: h.accountId, fetched: [], error: null, limited: false };
    for (const kind of kinds) {
      if (limitHit || !(await takeRequest(db, kind === 'county' ? 'record' : kind, now))) {
        limitHit = true;
        result.limited = true;
        break;
      }
      const error = await fetchOne(db, rentcast, h, kind, now);
      if (error) result.error ??= error;
      else result.fetched.push(kind);
    }
    await writeValue(db, h.accountId);
    results.push(result);
  }
  if (limitHit) {
    const usage = await rentcastUsage(db, now);
    await recordEvent(db, 'rentcast', `RentCast paused: ${usage.used} of ${RENTCAST_LIMIT} requests used in the last 31 days.`, {
      freesAt: usage.freesAt?.toISOString(),
    });
  }
  return results;
}

export async function getHome(db: Db, accountId: number | null) {
  if (!accountId) return null;
  const [h] = await db.select().from(homeDetails).where(eq(homeDetails.accountId, accountId));
  return h ? { ...h, ...homeValue(h) } : null;
}

