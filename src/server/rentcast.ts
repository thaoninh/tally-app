/** RentCast's automated value estimate (AVM) for one address. */
export type ValueEstimate = { valueCents: number; lowCents: number | null; highCents: number | null };
/** RentCast's long-term rent estimate per month. */
export type RentEstimate = { rentCents: number; lowCents: number | null; highCents: number | null };
/** The county's latest assessed value, from the public property record. */
export type CountyValue = { valueCents: number; year: number };

export class RentCastFailure extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.name = 'RentCastFailure';
    this.status = status;
  }
}

export type RentCastPort = {
  valueEstimate(address: string): Promise<ValueEstimate>;
  rentEstimate(address: string): Promise<RentEstimate>;
  countyValue(address: string): Promise<CountyValue>;
};

export const rentcastConfigured = (): boolean => Boolean(process.env.RENTCAST_API_KEY?.trim());

const toCents = (n: unknown): number | null =>
  typeof n === 'number' && Number.isFinite(n) && n > 0 ? Math.round(n * 100) : null;

/** The newest year in `taxAssessments` ({"2024": {year, value, …}}) that has a value. */
export function latestAssessment(record: unknown): CountyValue | null {
  const assessments = (record as { taxAssessments?: Record<string, { year?: number; value?: number }> } | null)?.taxAssessments;
  if (!assessments || typeof assessments !== 'object') return null;
  let best: CountyValue | null = null;
  for (const [key, a] of Object.entries(assessments)) {
    const year = Number(a?.year ?? key);
    const valueCents = toCents(a?.value);
    if (valueCents !== null && Number.isInteger(year) && (!best || year > best.year)) best = { valueCents, year };
  }
  return best;
}

export function realRentCast(
  apiKey = process.env.RENTCAST_API_KEY?.trim() ?? '',
  fetchImpl: typeof fetch = fetch,
): RentCastPort {
  async function get(path: string, address: string): Promise<unknown> {
    const url = new URL(`https://api.rentcast.io/v1/${path}`);
    url.searchParams.set('address', address);
    let response: Response;
    try {
      response = await fetchImpl(url, {
        headers: { accept: 'application/json', 'X-Api-Key': apiKey },
        signal: AbortSignal.timeout(30_000),
      });
    } catch {
      throw new RentCastFailure(0, 'Could not reach RentCast. Try again later.');
    }
    if (response.status === 401 || response.status === 403) {
      throw new RentCastFailure(response.status, 'RentCast rejected the API key. Check RENTCAST_API_KEY in Vercel.');
    }
    if (response.status === 404) {
      throw new RentCastFailure(404, 'RentCast could not find this address. Check it is written as "Street, City, State Zip".');
    }
    if (response.status === 429) {
      throw new RentCastFailure(429, 'RentCast says too many requests. Tally will try again next month.');
    }
    if (!response.ok) throw new RentCastFailure(response.status, `RentCast answered with an error (${response.status}).`);
    return response.json().catch(() => ({}));
  }

  return {
    async valueEstimate(address) {
      const body = (await get('avm/value', address)) as Record<string, unknown>;
      const valueCents = toCents(body.price);
      if (valueCents === null) throw new RentCastFailure(422, 'RentCast had no estimate for this address.');
      return { valueCents, lowCents: toCents(body.priceRangeLow), highCents: toCents(body.priceRangeHigh) };
    },
    async rentEstimate(address) {
      const body = (await get('avm/rent/long-term', address)) as Record<string, unknown>;
      const rentCents = toCents(body.rent);
      if (rentCents === null) throw new RentCastFailure(422, 'RentCast had no rent estimate for this address.');
      return { rentCents, lowCents: toCents(body.rentRangeLow), highCents: toCents(body.rentRangeHigh) };
    },
    async countyValue(address) {
      const body = await get('properties', address);
      const record = Array.isArray(body) ? body[0] : body;
      if (!record) throw new RentCastFailure(404, 'RentCast has no public record for this address.');
      const value = latestAssessment(record);
      if (!value) throw new RentCastFailure(422, 'The public record for this address has no assessed value.');
      return value;
    },
  };
}
