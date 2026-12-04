import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { accounts, homeDetails } from '@/db/schema';
import { refreshHomeValues, RENTCAST_LIMIT, rentcastUsage, setHomeValueSource } from './homes';
import { createMortgage, deleteMortgage, listMortgages, updateMortgage } from './loans';
import { latestAssessment, realRentCast, RentCastFailure, type RentCastPort } from './rentcast';
import { testDb } from './test-db';

const loan = {
  name: 'Home mortgage',
  lender: null,
  ratePercent: 6,
  paymentCents: 179865,
  escrowCents: 0,
  paymentDay: 1,
  balanceCents: 30_000_000,
  balanceDate: '2026-01-15',
  propertyId: null as number | null,
};

function fakeRentCast(values: Record<string, number>) {
  const calls: string[] = [];
  const find = (kind: string, address: string) => {
    calls.push(`${kind}:${address}`);
    const v = values[address];
    if (v === undefined) throw new RentCastFailure(404, 'RentCast could not find this address.');
    return v;
  };
  const port: RentCastPort = {
    async valueEstimate(address) {
      const v = find('value', address);
      return { valueCents: v, lowCents: v - 2_000_000, highCents: v + 2_000_000 };
    },
    async rentEstimate(address) {
      const v = find('rent', address);
      return { rentCents: Math.round(v / 200), lowCents: null, highCents: null };
    },
    async countyValue(address) {
      return { valueCents: find('county', address) - 5_000_000, year: 2026 };
    },
  };
  const valueCalls = () => calls.filter((c) => c.startsWith('value:')).length;
  return { port, calls, valueCalls };
}

describe('home values', () => {
  it('asks RentCast only when needed, keeps all three values, and counts the one you choose', async () => {
    const db = await testDb();
    const rc = fakeRentCast({ '1 Main St, Houston, TX 77002': 45_000_000 });
    const loanId = await createMortgage(db, loan);
    await updateMortgage(db, loanId, { ...loan, address: '1 Main St, Houston, TX 77002' });
    const t0 = new Date('2026-11-01T12:00:00Z');

    // A new address: value, rent and county, one request each.
    expect(await refreshHomeValues(db, { rentcast: rc.port, now: t0 })).toEqual([
      expect.objectContaining({ fetched: ['value', 'rent', 'county'], error: null, limited: false }),
    ]);
    const [m] = await listMortgages(db, '2026-11-01');
    expect(m!.home).toMatchObject({
      valueCents: 45_000_000,
      source: 'rentcast',
      estimateLowCents: 43_000_000,
      countyValueCents: 40_000_000,
      countyYear: 2026,
      rentCents: 225_000,
    });
    expect(m!.home!.equityCents).toBe(45_000_000 - m!.balanceCents);
    const homeId = m!.home!.accountId;
    const [account] = await db.select().from(accounts).where(eq(accounts.id, homeId));
    expect(account).toMatchObject({ type: 'real_estate', balanceCents: 45_000_000, name: 'Our home' });

    // Not again within the month, even when the daily job runs.
    await refreshHomeValues(db, { rentcast: rc.port, now: new Date('2026-11-20T12:00:00Z') });
    expect(rc.calls).toHaveLength(3);
    // Refresh button: at most once a day.
    expect(await refreshHomeValues(db, { rentcast: rc.port, now: new Date('2026-11-01T18:00:00Z'), force: true })).toEqual([]);
    await refreshHomeValues(db, { rentcast: rc.port, now: new Date('2026-11-02T13:00:00Z'), force: true });
    expect(rc.calls).toHaveLength(6);
    // A month later, estimates by themselves; the county waits for its quarter.
    await refreshHomeValues(db, { rentcast: rc.port, now: new Date('2026-12-03T12:00:00Z') });
    expect(rc.calls.slice(6)).toEqual(['value:1 Main St, Houston, TX 77002', 'rent:1 Main St, Houston, TX 77002']);

    // Your value is kept beside the others and doesn't replace the one you chose.
    await updateMortgage(db, loanId, { ...loan, address: '1 Main St, Houston, TX 77002', homeValueCents: 50_000_000 });
    expect((await listMortgages(db))[0]!.home).toMatchObject({ valueCents: 45_000_000, source: 'rentcast', manualValueCents: 50_000_000 });
    await setHomeValueSource(db, homeId, 'manual');
    expect((await listMortgages(db))[0]!.home).toMatchObject({ valueCents: 50_000_000, source: 'manual' });
    await setHomeValueSource(db, homeId, 'county');
    expect((await listMortgages(db))[0]!.home).toMatchObject({ valueCents: 40_000_000, source: 'county', estimateCents: 45_000_000 });
    expect((await db.select().from(accounts).where(eq(accounts.id, homeId)))[0]!.balanceCents).toBe(40_000_000);

    // An address RentCast can't find shows why, falls back to your value, and isn't asked about every day.
    await updateMortgage(db, loanId, { ...loan, address: '9 Nowhere Rd', homeValueCents: 50_000_000 });
    await refreshHomeValues(db, { rentcast: rc.port, now: new Date('2026-12-04T12:00:00Z') });
    const [after] = await db.select().from(homeDetails).where(eq(homeDetails.accountId, homeId));
    expect(after!.estimateError).toMatch(/could not find/);
    expect((await listMortgages(db))[0]!.home).toMatchObject({ valueCents: 50_000_000, source: 'manual', valueSource: 'county' });
    const tried = rc.calls.length;
    await refreshHomeValues(db, { rentcast: rc.port, now: new Date('2026-12-05T12:00:00Z') });
    expect(rc.calls).toHaveLength(tried);

    // Removing the mortgage removes its home.
    await deleteMortgage(db, loanId);
    expect(await db.select().from(accounts).where(eq(accounts.id, homeId))).toHaveLength(0);
  });

  it('stops at 48 requests in 31 days', async () => {
    const db = await testDb();
    const addresses: Record<string, number> = {};
    for (let i = 0; i < 20; i++) addresses[`${i} Elm St`] = 30_000_000;
    const rc = fakeRentCast(addresses);
    for (let i = 0; i < 20; i++) {
      const loanId = await createMortgage(db, { ...loan, name: `Loan ${i}` });
      await updateMortgage(db, loanId, { ...loan, name: `Loan ${i}`, address: `${i} Elm St` });
    }
    const now = new Date('2026-11-10T12:00:00Z');
    const results = await refreshHomeValues(db, { rentcast: rc.port, now });
    expect(rc.calls).toHaveLength(RENTCAST_LIMIT);
    expect(results.some((r) => r.limited)).toBe(true);
    expect(await rentcastUsage(db, now)).toMatchObject({ used: 48, left: 0, freesAt: new Date('2026-12-11T12:00:00Z') });
    // Still paused later the same month…
    await refreshHomeValues(db, { rentcast: rc.port, now: new Date('2026-11-30T12:00:00Z'), force: true });
    expect(rc.calls).toHaveLength(RENTCAST_LIMIT);
    // …and going again once the old requests are 31 days old.
    await refreshHomeValues(db, { rentcast: rc.port, now: new Date('2026-12-12T12:00:00Z') });
    expect(rc.calls.length).toBeGreaterThan(RENTCAST_LIMIT);
    expect((await rentcastUsage(db, new Date('2026-12-12T12:00:00Z'))).used).toBeLessThanOrEqual(RENTCAST_LIMIT);
  });

  it('reads RentCast answers and errors', async () => {
    const reply = (status: number, body: unknown) => async () => new Response(JSON.stringify(body), { status });
    const ok = realRentCast('key', reply(200, { price: 412345.6, priceRangeLow: 380000, priceRangeHigh: 440000 }) as typeof fetch);
    expect(await ok.valueEstimate('1 Main St')).toEqual({ valueCents: 41234560, lowCents: 38000000, highCents: 44000000 });
    await expect(realRentCast('bad', reply(401, {}) as typeof fetch).valueEstimate('x')).rejects.toThrow(/API key/);
    await expect(realRentCast('k', reply(200, { summary: 'x' }) as typeof fetch).valueEstimate('x')).rejects.toThrow(/no estimate/);
    let sentKey: string | null = null;
    const spy = (async (_url: URL, init?: RequestInit) => {
      sentKey = new Headers(init?.headers).get('X-Api-Key');
      return new Response(JSON.stringify({ price: 1 }), { status: 200 });
    }) as typeof fetch;
    await realRentCast('secret-key', spy).valueEstimate('x');
    expect(sentKey).toBe('secret-key');
    const rent = realRentCast('k', reply(200, { rent: 2150, rentRangeLow: 1900, rentRangeHigh: 2400 }) as typeof fetch);
    expect(await rent.rentEstimate('x')).toEqual({ rentCents: 215000, lowCents: 190000, highCents: 240000 });
    const record = { taxAssessments: { '2023': { year: 2023, value: 300000 }, '2025': { year: 2025, value: 341250 } } };
    expect(await realRentCast('k', reply(200, [record]) as typeof fetch).countyValue('x')).toEqual({ valueCents: 34125000, year: 2025 });
    await expect(realRentCast('k', reply(200, []) as typeof fetch).countyValue('x')).rejects.toThrow(/no public record/);
    expect(latestAssessment({})).toBeNull();
  });
});
