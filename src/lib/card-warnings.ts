/**
 * What to watch out for on each credit card (bug #34 follow-up): a benefit about to end, a statement
 * credit that will reset before it's used, the next annual fee, a fee that no longer matches Tally's
 * list, perks that have to be turned on first, and changes the issuer announced. The Fees vs. benefits
 * page lists them and the daily job sends each one once per stage (`tag`).
 */
import type { CardsReview } from './card-review';
import { VERDICT_LABELS } from './card-review';
import { moneyWhole } from './format';

export type CardWarningKind = 'ending' | 'reset' | 'fee' | 'fee_changed' | 'activate' | 'change';

export type CardWarning = {
  /** Same for the same warning at the same stage, so it's sent once. */
  tag: string;
  accountId: number;
  card: string;
  kind: CardWarningKind;
  /** The day it's about; null when it has no date (perks to turn on). */
  due: string | null;
  /** Days from today to `due`. */
  daysLeft: number | null;
  title: string;
  body: string;
};

/** Days before `due` when a warning first shows; a later, closer stage is sent again. */
export const STAGES: Record<'ending' | 'reset' | 'monthly' | 'fee' | 'change', number[]> = {
  ending: [60, 14],
  reset: [30, 7],
  monthly: [7],
  fee: [30],
  change: [60, 14],
};

const DAY = 86_400_000;
const time = (iso: string) => Date.parse(`${iso}T00:00:00Z`);
const iso = (ms: number) => new Date(ms).toISOString().slice(0, 10);
export const addDays = (date: string, days: number) => iso(time(date) + days * DAY);
export const daysFrom = (from: string, to: string) => Math.round((time(to) - time(from)) / DAY);
export function addYears(date: string, years: number) {
  const d = new Date(time(date));
  d.setUTCFullYear(d.getUTCFullYear() + years);
  return iso(d.getTime());
}

/** The closest stage `daysLeft` has reached, or null when it's still too far off (or past). */
export function stageFor(stages: number[], daysLeft: number): number | null {
  if (daysLeft < 0) return null;
  const reached = stages.filter((s) => daysLeft <= s);
  return reached.length ? Math.min(...reached) : null;
}

/** The last day of a `YYYY-MM` month. */
export function monthEnd(month: string): string {
  const [y, m] = month.split('-').map(Number) as [number, number];
  return iso(Date.UTC(y, m, 0));
}

/** The stretch an unused credit has to be used in, as of today; null when Tally can't tell. */
export function creditPeriod(period: 'anniversary' | 'calendar' | 'half', today: string, lastFeeDate: string | null) {
  const year = today.slice(0, 4);
  if (period === 'calendar') return { start: `${year}-01-01`, end: `${year}-12-31`, share: 1 };
  if (period === 'half') {
    return today.slice(5) < '07-01' ? { start: `${year}-01-01`, end: `${year}-06-30`, share: 2 } : { start: `${year}-07-01`, end: `${year}-12-31`, share: 2 };
  }
  // A card year starts when the yearly fee posts.
  if (!lastFeeDate) return null;
  const end = addDays(addYears(lastFeeDate, 1), -1);
  return end >= today ? { start: lastFeeDate, end, share: 1 } : null;
}

const dateFormat = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
/** "Dec 31, 2026". */
const dateText = (date: string) => dateFormat.format(new Date(time(date)));
const daysText = (n: number) => (n === 0 ? 'today' : n === 1 ? 'tomorrow' : `in ${n} days`);

/** Every warning for these cards as of `today`, soonest first. */
export function cardWarnings(review: CardsReview, today: string): CardWarning[] {
  const out: CardWarning[] = [];
  for (const card of review.cards) {
    const catalog = card.catalog;
    // Banks often name every card "CREDIT CARD": the product's name says which one it is.
    const base = { accountId: card.accountId, card: catalog?.name ?? card.name };

    // The next annual fee: decide before it posts.
    if (card.lastFeeDate && card.feeCents > 0) {
      const due = addYears(card.lastFeeDate, 1);
      const left = daysFrom(today, due);
      const stage = stageFor(STAGES.fee, left);
      if (stage !== null) {
        const unused = catalog && catalog.leftCents > 0 ? ` ${moneyWhole(catalog.leftCents)} a year of its benefits went unused.` : '';
        out.push({
          ...base,
          tag: `card-fee-${card.accountId}-${due}`,
          kind: 'fee',
          due,
          daysLeft: left,
          title: `${base.card}: ${moneyWhole(card.feeCents)} annual fee around ${dateText(due)}`,
          body: `In the last 12 months it was worth ${moneyWhole(card.valueCents)} (${VERDICT_LABELS[card.verdict].toLowerCase()}).${unused} Decide before it posts whether to keep it, ask for a retention offer, or downgrade to a no-fee card.`,
        });
      }
    }
    if (!catalog) continue;

    // The bank charged a different fee than Tally's list: the fee changed, or the list is out of date.
    if (card.feeCents > 0 && card.lastFeeDate && card.feeCents !== catalog.annualFeeCents) {
      out.push({
        ...base,
        tag: `card-fee-changed-${card.accountId}-${card.lastFeeDate}`,
        kind: 'fee_changed',
        due: null,
        daysLeft: null,
        title: `${base.card}: fee was ${moneyWhole(card.feeCents)}, not ${moneyWhole(catalog.annualFeeCents)}`,
        body: `The card’s fee changed, or Tally’s list of its benefits is out of date (checked ${dateText(catalog.checkedOn)}). Check what ${catalog.name} offers now: benefits often change along with the fee.`,
      });
    }

    for (const b of catalog.benefits) {
      if (b.status === 'off') continue;

      // A benefit the issuer is ending.
      if (b.until && b.until >= today) {
        const left = daysFrom(today, b.until);
        const stage = stageFor(STAGES.ending, left);
        if (stage !== null) {
          const used = b.lastMatchedDate !== null || b.status === 'using';
          out.push({
            ...base,
            tag: `card-ending-${card.accountId}-${b.key}-${b.until}-${stage}`,
            kind: 'ending',
            due: b.until,
            daysLeft: left,
            title: `${base.card}: ${b.name} ends ${dateText(b.until)}`,
            body: used
              ? `Its last day is ${daysText(left)}. After that the card is worth up to ${moneyWhole(b.faceCents)} a year less.`
              : `Not used yet, and it ends ${daysText(left)}. ${b.how}`,
          });
        }
      }

      // A monthly credit used at checkout, not used yet this month.
      if (b.months) {
        const month = today.slice(0, 7);
        const end = monthEnd(month);
        if (b.until && b.until <= end) continue; // the ending warning covers it
        if (b.lastMatchedDate && b.lastMatchedDate >= `${month}-01`) continue;
        const left = daysFrom(today, end);
        const stage = stageFor(STAGES.monthly, left);
        if (stage === null) continue;
        out.push({
          ...base,
          tag: `card-monthly-${card.accountId}-${b.key}-${month}`,
          kind: 'reset',
          due: end,
          daysLeft: left,
          title: `${base.card}: ${b.name} not used this month`,
          body: `No charge for it on the card since ${dateText(`${month}-01`)}, and this month’s ${moneyWhole(Math.round(b.faceCents / 12))} is lost after ${dateText(end)}. ${b.how}`,
        });
        continue;
      }

      // A statement credit that will reset before it's used.
      if (b.period && !b.toggle) {
        const span = creditPeriod(b.period, today, card.lastFeeDate);
        if (!span || (b.until && b.until <= span.end)) continue; // the ending warning covers it
        if (b.lastMatchedDate && b.lastMatchedDate >= span.start) continue;
        const left = daysFrom(today, span.end);
        const stage = stageFor(STAGES.reset, left);
        if (stage === null) continue;
        const amount = Math.round(b.faceCents / span.share);
        out.push({
          ...base,
          tag: `card-reset-${card.accountId}-${b.key}-${span.end}-${stage}`,
          kind: 'reset',
          due: span.end,
          daysLeft: left,
          title: `${base.card}: use your ${moneyWhole(amount)} ${b.name.replace(/^\$[\d,]+\s*/, '')} by ${dateText(span.end)}`,
          body: `No credit for it since ${dateText(span.start)}, and what’s unused is lost after ${dateText(span.end)}. ${b.how}`,
        });
      }
    }

    // Perks that pay out only after they're turned on, and that nobody has marked yet.
    const toActivate = catalog.benefits.filter((b) => b.activate && b.toggle && b.using === null);
    if (toActivate.length > 0) {
      const names = toActivate.map((b) => b.name);
      out.push({
        ...base,
        tag: `card-activate-${card.accountId}-${toActivate.map((b) => b.key).join('-')}`,
        kind: 'activate',
        due: null,
        daysLeft: null,
        title: `${base.card}: ${toActivate.length} perk${toActivate.length === 1 ? '' : 's'} to turn on`,
        body: `${names.join(', ')} only pay out once turned on with ${catalog.issuer}. Turn on the ones you’d use, then mark each “I use this” or “Not using” under the card on Fees vs. benefits.`,
      });
    }

    // Changes the issuer announced.
    for (const change of catalog.changes) {
      if (change.on < today) continue;
      const left = daysFrom(today, change.on);
      const stage = stageFor(STAGES.change, left);
      if (stage === null) continue;
      out.push({
        ...base,
        tag: `card-change-${card.accountId}-${change.key}-${stage}`,
        kind: 'change',
        due: change.on,
        daysLeft: left,
        title: `${base.card}: changing ${dateText(change.on)}`,
        body: `${change.what} ${change.watchOut}`,
      });
    }
  }
  return out.sort((a, b) => (a.due ?? '9999').localeCompare(b.due ?? '9999') || a.card.localeCompare(b.card));
}
