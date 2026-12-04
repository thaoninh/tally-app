const usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });
const usdWhole = new Intl.NumberFormat('en-US', {
  style: 'currency',
  currency: 'USD',
  maximumFractionDigits: 0,
});
const compact = new Intl.NumberFormat('en-US', {
  style: 'currency',
  currency: 'USD',
  notation: 'compact',
  maximumFractionDigits: 1,
});

export const money = (cents: number): string => usd.format(cents / 100);
export const moneyWhole = (cents: number): string => usdWhole.format(Math.round(cents / 100));
export const moneyCompact = (cents: number): string => compact.format(cents / 100);

const dayFormat = new Intl.DateTimeFormat('en-US', {
  month: 'short',
  day: 'numeric',
  timeZone: 'UTC',
});
const longDay = new Intl.DateTimeFormat('en-US', {
  weekday: 'short',
  month: 'short',
  day: 'numeric',
  year: 'numeric',
  timeZone: 'UTC',
});
const monthFormat = new Intl.DateTimeFormat('en-US', {
  month: 'short',
  year: 'numeric',
  timeZone: 'UTC',
});
const monthShort = new Intl.DateTimeFormat('en-US', { month: 'short', timeZone: 'UTC' });

const utc = (iso: string) => new Date(`${iso.slice(0, 10)}T00:00:00Z`);
export const shortDate = (iso: string): string => dayFormat.format(utc(iso));
export const longDate = (iso: string): string => longDay.format(utc(iso));
export const monthLabel = (ym: string): string => monthFormat.format(utc(`${ym}-01`));
export const monthAbbr = (ym: string): string => monthShort.format(utc(`${ym}-01`));

export function timeAgo(value: Date | string | null): string {
  if (!value) return 'never';
  const seconds = Math.round((Date.now() - new Date(value).getTime()) / 1000);
  if (seconds < 60) return 'just now';
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours} h ago`;
  const days = Math.round(hours / 24);
  return `${days} day${days === 1 ? '' : 's'} ago`;
}

/** Today in the household's time zone, as YYYY-MM-DD. */
export function todayIso(timeZone = process.env.TZ_HOUSEHOLD ?? 'America/Los_Angeles'): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone }).format(new Date());
}

export const AREA_LABELS = {
  personal: 'Personal',
  job: 'Job',
  rental: 'Business investment',
  business: 'Business',
  card_benefit: 'Card benefits',
} as const;

export const FLAG_COLORS = { fixed: '#0d9488', recurring: '#0891b2' } as const;

export const AREA_COLORS = {
  job: '#16a34a',
  rental: '#2563eb',
  business: '#9333ea',
  card_benefit: '#d97706',
  personal: '#64748b',
} as const;
