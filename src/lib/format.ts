const usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });
const usdWhole = new Intl.NumberFormat('en-US', {
  style: 'currency',
  currency: 'USD',
  maximumFractionDigits: 0,
});
/** Never "-$0.00": a negated zero (`-0`, e.g. `-s.spending` when nothing was spent) is plain zero. */
export const money = (cents: number): string => usd.format((cents || 0) / 100);
export const moneyWhole = (cents: number): string => usdWhole.format(Math.round(cents / 100) || 0);

const COMPACT_UNITS = [
  { size: 1, suffix: '' },
  { size: 1_000, suffix: 'K' },
  { size: 1_000_000, suffix: 'M' },
  { size: 1_000_000_000, suffix: 'B' },
  { size: 1_000_000_000_000, suffix: 'T' },
] as const;

/**
 * Short money for charts and Forecast: "$190K", "$1.5K", "$6.3M", "-$12". At most one decimal and never
 * a trailing ".0". Worked out in integer cents rather than with Intl's compact notation, whose output
 * differs between ICU versions (Node writes "$190.0K" where browsers write "$190K"), which made the
 * server's and the browser's Forecast disagree and React report a hydration error.
 */
export function moneyCompact(cents: number): string {
  const abs = Math.abs(Math.round(cents));
  let unit = 0;
  while (unit < COMPACT_UNITS.length - 1 && abs >= COMPACT_UNITS[unit + 1]!.size * 100) unit += 1;
  // Tenths of the unit, rounded half up; one that rounds up to 1,000 of its unit moves to the next one.
  let tenths = Math.round(abs / (COMPACT_UNITS[unit]!.size * 10));
  if (tenths >= 10_000 && unit < COMPACT_UNITS.length - 1) {
    unit += 1;
    tenths = Math.round(abs / (COMPACT_UNITS[unit]!.size * 10));
  }
  const whole = Math.floor(tenths / 10).toLocaleString('en-US');
  const digit = tenths % 10;
  const sign = cents < 0 && tenths > 0 ? '-' : '';
  return `${sign}$${whole}${digit ? `.${digit}` : ''}${COMPACT_UNITS[unit]!.suffix}`;
}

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
/** A chart's month labels: "Dec", or "Dec ’25" when the same month shows twice (a trailing 12 months starts and ends in it). */
export function monthTick(months: string[]) {
  const twice = new Set(months.map((m) => m.slice(5)).filter((m, i, all) => all.indexOf(m) !== i));
  return (m: string) => (twice.has(String(m).slice(5)) ? `${monthAbbr(m)} ’${String(m).slice(2, 4)}` : monthAbbr(m));
}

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

/**
 * Hero and summary numbers (net worth, a page's top totals): whole dollars once the amount is $10,000 or
 * more, where cents are only noise; smaller amounts keep their cents. Lists and transactions keep cents
 * (use `money`).
 */
export const HERO_WHOLE_FROM_CENTS = 1_000_000;
export const heroMoney = (cents: number): string => (Math.abs(cents) >= HERO_WHOLE_FROM_CENTS ? moneyWhole(cents) : money(cents));

/**
 * The one way to show a percentage: one decimal place ("12.5%"). `fraction` is 0.125 for 12.5%.
 * `signed` adds + for gains; losses always get a minus sign, like amounts. Null (nothing to compare) shows "—".
 */
export function percent(fraction: number | null, { signed = false }: { signed?: boolean } = {}): string {
  if (fraction === null || !Number.isFinite(fraction)) return '—';
  const rounded = Math.round(fraction * 1000) / 10;
  const text = `${Math.abs(rounded).toFixed(1)}%`;
  if (rounded === 0) return signed ? '0.0%' : text;
  if (rounded < 0) return `-${text}`;
  return signed ? `+${text}` : text;
}

/** `part` as a share of `whole` ("25.0%"), or "—" when there's no whole to compare with. */
export const percentOf = (part: number, whole: number): string => (whole === 0 ? '—' : percent(part / whole));

/**
 * The one way to write an amount whose sign says which way the money went: "+$2,200.00" in,
 * "-$9,726.69" out, "$0.00" for nothing (never "-$0.00"). Pair it with `amountTone` for the color.
 * `hero` drops the cents from $10,000 up, as `heroMoney`.
 */
export function signedMoney(cents: number, { hero = false }: { hero?: boolean } = {}): string {
  if (cents === 0) return money(0);
  const text = hero ? heroMoney(cents) : money(cents);
  return cents > 0 ? `+${text}` : text;
}

/**
 * The app-wide color for an amount (Tailwind class): green for money in or a gain, the normal text
 * color for money out (its minus sign says so), and red only when the number is a warning, such as
 * overspending or being over budget. `warn` marks those.
 */
export function amountTone(cents: number, { warn = false }: { warn?: boolean } = {}): string {
  if (warn && cents < 0) return 'text-neg';
  return cents > 0 ? 'text-pos' : '';
}
