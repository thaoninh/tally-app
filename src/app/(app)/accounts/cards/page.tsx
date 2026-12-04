import { ArrowLeft, BellRing, CalendarClock, CheckCircle2, CircleAlert, CircleDashed, CircleMinus, Power, Receipt, TriangleAlert } from 'lucide-react';
import Link from 'next/link';
import { CardAdvice } from '@/components/CardAdvice';
import { CardLookup } from '@/components/CardLookup';
import { SharedListRefresh } from '@/components/SharedCardList';
import { CardProductPicker, PerkToggle } from '@/components/CardBenefitControls';
import { FeatureOff } from '@/components/Features';
import { Card, Empty, Money, PageHeader } from '@/components/ui';
import { getDb } from '@/db';
import { buildCardPrompt, cardHasActivity, VERDICT_LABELS, type BenefitLine, type BenefitStatus, type CardCatalog, type CardReview, type CardVerdict } from '@/lib/card-review';
import { cardWarnings, type CardWarning, type CardWarningKind } from '@/lib/card-warnings';
import { longDate, money, shortDate, todayIso } from '@/lib/format';
import { cardRequestUrl } from '@/lib/shared-cards';
import { geminiConfigured } from '@/server/ai';
import { AI_DAILY_LIMIT } from '@/server/advice';
import { requireUser } from '@/server/auth';
import { cardAdviceState, cardReview } from '@/server/card-review';
import { listCardProducts, lookupState, lookupTopic, pendingCardUpdates, type CardUpdate, type LookupState } from '@/server/card-products';
import { myFeatures } from '@/server/features';
import { cardDataRepo, sharedCardFeedState, type SharedFeed } from '@/server/shared-cards';

export const metadata = { title: 'Card fees vs. benefits' };

type Options = { key: string; name: string }[];

const VERDICT_STYLE: Record<CardVerdict, { className: string; icon: typeof CheckCircle2 }> = {
  covered: { className: 'bg-pos/10 text-pos', icon: CheckCircle2 },
  partly: { className: 'bg-warn-soft text-warn', icon: CircleDashed },
  not_covered: { className: 'bg-neg/10 text-neg', icon: CircleAlert },
  no_fee: { className: 'bg-surface-2 text-muted', icon: CircleMinus },
};

function Verdict({ verdict }: { verdict: CardVerdict }) {
  const { className, icon: Icon } = VERDICT_STYLE[verdict];
  return (
    <span className={`inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-xs font-semibold ${className}`} data-testid="card-verdict">
      <Icon className="size-3.5" aria-hidden /> {VERDICT_LABELS[verdict]}
    </span>
  );
}

/** What the verdict means in one sentence, with the numbers. */
function summary(c: CardReview): string {
  if (c.verdict === 'no_fee') return c.valueCents > 0 ? `No annual fee found in the last 12 months; it was worth ${money(c.valueCents)}.` : 'No annual fee found in the last 12 months, and no benefits.';
  if (c.verdict === 'covered') return `Benefits covered the fee ${(c.valueCents / c.feeCents).toFixed(1)}× — ${money(c.netCents)} ahead.`;
  return `Benefits covered ${c.coveredPercent}% of the fee — ${money(-c.netCents)} short. Use more of its credits or rethink the card.`;
}


const STATUS_STYLE: Record<BenefitStatus, { label: (b: BenefitLine) => string; className: string }> = {
  used: { label: (b) => `Used ${money(b.valueCents)}`, className: 'bg-pos/10 text-pos' },
  partly: { label: (b) => `Used ${money(b.valueCents)} of ${money(b.faceCents)}`, className: 'bg-warn-soft text-warn' },
  using: { label: (b) => `You use it · ${money(b.valueCents)}`, className: 'bg-pos/10 text-pos' },
  expected: { label: (b) => `Each anniversary · ${money(b.valueCents)}`, className: 'bg-pos/10 text-pos' },
  unused: { label: () => 'Not used yet', className: 'bg-neg/10 text-neg' },
  off: { label: () => 'Not using', className: 'bg-surface-2 text-muted' },
};

const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** A monthly credit (bug #31): which of the last 12 months the card shows it was used in. */
function MonthStrip({ months, faceCents }: { months: { month: string; used: boolean }[]; faceCents: number }) {
  const used = months.filter((m) => m.used).length;
  return (
    <div className="mt-1.5" data-testid="benefit-months">
      <p className="text-xs text-muted">
        Used in {used} of the last 12 months · {money(Math.round(faceCents / 12))} a month
      </p>
      <ol className="mt-1 grid grid-cols-6 gap-1 sm:grid-cols-12">
        {months.map((m) => {
          const name = MONTH_NAMES[Number(m.month.slice(5)) - 1];
          return (
            <li
              key={m.month}
              title={`${name} ${m.month.slice(0, 4)}: ${m.used ? 'used' : 'not used'}`}
              className={`rounded-md px-1 py-0.5 text-center text-[11px] font-medium ${m.used ? 'bg-pos/10 text-pos' : 'bg-surface-2 text-muted'}`}
            >
              {name}
              <span className="sr-only">{m.used ? ' used' : ' not used'}</span>
            </li>
          );
        })}
      </ol>
    </div>
  );
}

function BenefitRow({ accountId, b }: { accountId: number; b: BenefitLine }) {
  const style = STATUS_STYLE[b.status];
  return (
    <li className="py-2.5" data-testid="card-benefit">
      <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1">
        <span className="min-w-0 flex-1 break-words font-medium">{b.name}</span>
        <span className={`shrink-0 rounded-full px-2 py-0.5 text-xs font-semibold ${style.className}`}>{style.label(b)}</span>
      </div>
      <p className="mt-0.5 text-xs text-muted">
        {b.faceCents > 0 && `Worth ${money(b.faceCents)} a year · `}
        {b.resets}
        {b.until && ` · offered until ${shortDate(b.until)}, ${b.until.slice(0, 4)}`}
      </p>
      {b.months && <MonthStrip months={b.months} faceCents={b.faceCents} />}
      {(b.status === 'unused' || b.status === 'partly' || b.status === 'off') && <p className="mt-1 text-xs">{b.how}</p>}
      {b.toggle && b.matchedCents === 0 && <PerkToggle accountId={accountId} benefitKey={b.key} using={b.using} label={b.name} />}
    </li>
  );
}

const WARNING_STYLE: Record<CardWarningKind, { className: string; icon: typeof BellRing }> = {
  ending: { className: 'bg-warn-soft text-warn', icon: CalendarClock },
  reset: { className: 'bg-warn-soft text-warn', icon: CalendarClock },
  fee: { className: 'bg-accent/10 text-accent', icon: Receipt },
  fee_changed: { className: 'bg-neg/10 text-neg', icon: TriangleAlert },
  activate: { className: 'bg-surface-2 text-muted', icon: Power },
  change: { className: 'bg-warn-soft text-warn', icon: BellRing },
};

const whenText = (w: CardWarning) =>
  w.daysLeft === null ? null : w.daysLeft === 0 ? 'Today' : w.daysLeft === 1 ? 'Tomorrow' : `${w.daysLeft} days`;

/** Benefits about to end or reset, the next fee, perks to turn on: the same list the daily notices come from. */
function WatchOut({ warnings }: { warnings: CardWarning[] }) {
  if (warnings.length === 0) return null;
  return (
    <details open={warnings.length <= 4} className="rounded-2xl border border-line bg-surface p-4" data-testid="card-warnings">
      <summary className="cursor-pointer font-semibold">
        Watch out · {warnings.length} thing{warnings.length === 1 ? '' : 's'} on your cards
      </summary>
      <ul className="mt-2 divide-y divide-line">
        {warnings.map((w) => {
          const { className, icon: Icon } = WARNING_STYLE[w.kind];
          const when = whenText(w);
          return (
            <li key={w.tag} className="flex gap-3 py-2.5" data-testid="card-warning">
              <span className={`mt-0.5 inline-flex size-7 shrink-0 items-center justify-center rounded-full ${className}`}>
                <Icon className="size-4" aria-hidden />
              </span>
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1">
                  <span className="min-w-0 flex-1 break-words text-sm font-medium">{w.title}</span>
                  {when && <span className={`shrink-0 rounded-full px-2 py-0.5 text-xs font-semibold ${className}`}>{when}</span>}
                </div>
                <p className="mt-0.5 text-xs text-muted">{w.body}</p>
              </div>
            </li>
          );
        })}
      </ul>
      <p className="mt-2 text-[11px] text-muted">Tally sends each of these once as a notification, and again as the day gets close.</p>
    </details>
  );
}

/** Where the card list comes from: the shared list's state, and a button to get the latest now. */
function SharedListSection({ repo, feed }: { repo: string | null; feed: SharedFeed | null }) {
  if (!repo) return null;
  const skipped = (feed?.skipped as string[] | undefined) ?? [];
  return (
    <section className="space-y-2 rounded-2xl border border-line p-4 text-sm" data-testid="shared-card-list">
      <h2 className="font-semibold">Shared card list</h2>
      <p className="text-xs text-muted">
        Card benefits kept current for everyone using Tally, at{' '}
        <a href={`https://github.com/${repo}`} target="_blank" rel="noreferrer" className="text-accent underline">
          github.com/{repo}
        </a>
        . Tally downloads it every day and sends nothing about you. Cards you edit here keep your version.
      </p>
      {feed?.updatedOn ? (
        <p className="text-xs">
          {feed.cardCount} card{feed.cardCount === 1 ? '' : 's'}, updated {shortDate(feed.updatedOn)}, {feed.updatedOn.slice(0, 4)} · last checked {shortDate(feed.checkedAt.toISOString().slice(0, 10))}
        </p>
      ) : (
        <p className="text-xs">Not downloaded yet.</p>
      )}
      {feed?.error && <p className="text-xs text-neg">The last try didn’t work: {feed.error}</p>}
      {skipped.length > 0 && (
        <p className="text-xs text-warn">
          {skipped.length} card{skipped.length === 1 ? '' : 's'} in the list didn’t pass Tally’s checks and {skipped.length === 1 ? 'was' : 'were'} left out.
        </p>
      )}
      <SharedListRefresh />
    </section>
  );
}

/** Findings from a lookup or monthly re-check, waiting for someone to apply or dismiss them. */
function UpdatesToReview({ updates }: { updates: CardUpdate[] }) {
  if (updates.length === 0) return null;
  return (
    <section className="rounded-2xl border border-accent/40 bg-accent/5 p-4" data-testid="card-updates">
      <h2 className="font-semibold">Benefit updates to review</h2>
      <ul className="mt-2 divide-y divide-line">
        {updates.map((u) => (
          <li key={u.id}>
            <Link href={`/accounts/cards/updates/${u.id}`} className="flex min-h-11 items-center justify-between gap-3 py-2 text-sm hover:text-accent">
              <span className="min-w-0 break-words font-medium">{u.current ? u.data.name : `New card: ${u.data.name}`}</span>
              <span className="shrink-0 text-xs text-muted">
                {!u.searched && <span className="text-warn">Not checked on the web · </span>}
                {u.current ? `${u.changes.length} change${u.changes.length === 1 ? '' : 's'}` : 'Review'} ›
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}

function CatalogSection({ c, k }: { c: CardReview; k: CardCatalog }) {
  const counted = k.benefits.reduce((s, b) => s + b.valueCents, 0);
  return (
    <div className="mt-3 space-y-3 text-sm">
      <details className="rounded-xl border border-line p-3" data-testid="card-benefits">
        <summary className="cursor-pointer">
          <span className="inline-flex w-[calc(100%-1.25rem)] justify-between gap-3 font-semibold">
            <span>
              Benefits · {k.benefits.filter((b) => b.valueCents > 0).length} of {k.benefits.length} used
            </span>
            <Money cents={counted} />
          </span>
          {k.leftCents > 0 && <span className="mt-0.5 block text-xs font-medium text-warn">{money(k.leftCents)} a year not used yet — tap to see how to use them</span>}
        </summary>
        <ul className="divide-y divide-line">
          {k.benefits.map((b) => (
            <BenefitRow key={b.key} accountId={c.accountId} b={b} />
          ))}
        </ul>
      </details>
      <details className="rounded-xl border border-line p-3">
        <summary className="flex cursor-pointer justify-between gap-3 font-semibold">
          <span>Rewards on spending (estimate)</span>
          <Money cents={k.rewards.cents} />
        </summary>
        <p className="mt-1 text-xs text-muted">
          About {k.rewards.points.toLocaleString('en-US')} {k.pointsLabel} at the card’s rates, valued at {k.pointCents}¢ each.
          {k.redeemedCents > 0 && ` ${money(k.redeemedCents)} you already cashed in is part of this, so it isn’t counted twice.`}
        </p>
        <ul className="mt-2 space-y-1">
          {k.rewards.lines.map((l) => (
            <li key={l.label} className="flex justify-between gap-3 text-xs">
              <span className="min-w-0 break-words">
                {l.label} · {l.rate}× on {money(l.spendCents)}
              </span>
              <span className="shrink-0">{l.points.toLocaleString('en-US')}</span>
            </li>
          ))}
        </ul>
      </details>
      {k.otherCreditsCents > 0 && (
        <p className="flex justify-between gap-3 px-3 text-xs">
          <span>Other credits on this card</span>
          <Money cents={k.otherCreditsCents} />
        </p>
      )}
      <details className="px-3 text-xs text-muted">
        <summary className="cursor-pointer">Also included, and where this list comes from</summary>
        <ul className="mt-1 list-disc pl-4">
          {k.alsoIncluded.map((a) => (
            <li key={a}>{a}</li>
          ))}
        </ul>
        <p className="mt-1">
          Checked {shortDate(k.checkedOn)}, {k.checkedOn.slice(0, 4)}
          {k.sources.length > 0 && ' against '}
          {k.sources.map((u, i) => (
            <a key={u} href={u} target="_blank" rel="noreferrer" className="text-accent underline">
              {i ? ', ' : ''}the issuer’s page
            </a>
          ))}
          . Issuers change benefits often; Tally checks each card you use once a month.
        </p>
      </details>
      <Link href={`/accounts/cards/products/${k.key}`} className="inline-flex min-h-11 items-center px-3 text-sm font-medium text-accent hover:underline" data-testid="card-benefits-link">
        Check or edit this card’s benefits
      </Link>
    </div>
  );
}

function CardRow({
  c,
  options,
  lookup,
  geminiReady,
  repo,
}: {
  c: CardReview;
  options: Options;
  lookup: LookupState | null;
  geminiReady: boolean;
  repo: string | null;
}) {
  const share = c.feeCents > 0 ? Math.min(100, Math.max(0, c.coveredPercent ?? 0)) : 0;
  return (
    <Card>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <Link href={`/transactions?account=${c.accountId}`} className="font-semibold hover:text-accent">
            {c.name}
          </Link>
          {c.institutionName && <p className="text-xs text-muted">{c.institutionName}</p>}
          {(c.feeCents > 0 || c.catalog) && (
            <CardProductPicker accountId={c.accountId} value={c.catalog?.key ?? null} guessed={c.catalog?.guessed ?? false} options={options} />
          )}
        </div>
        <Verdict verdict={c.verdict} />
      </div>

      <dl className="mt-3 grid grid-cols-3 gap-2 text-sm">
        <div>
          <dt className="text-xs text-muted">Annual fee</dt>
          <dd className="font-semibold">{c.feeCents > 0 ? money(c.feeCents) : '—'}</dd>
        </div>
        <div>
          <dt className="text-xs text-muted">{c.catalog ? 'Value' : 'Benefits'}</dt>
          <dd className="font-semibold text-pos">{money(c.valueCents)}</dd>
        </div>
        <div>
          <dt className="text-xs text-muted">Net</dt>
          <dd className={`font-semibold ${c.netCents >= 0 ? 'text-pos' : 'text-neg'}`}>
            <Money cents={c.netCents} signed />
          </dd>
        </div>
      </dl>

      {c.feeCents > 0 && (
        <div className="mt-3 h-2 overflow-hidden rounded-full bg-surface-2" role="img" aria-label={`${c.coveredPercent}% of the fee covered`}>
          <div className={`h-full rounded-full ${c.verdict === 'covered' ? 'bg-pos' : c.verdict === 'partly' ? 'bg-warn' : 'bg-neg'}`} style={{ width: `${share}%` }} />
        </div>
      )}
      <p className="mt-2 text-sm">{summary(c)}</p>
      {c.lastFeeDate && <p className="mt-0.5 text-xs text-muted">Last fee {shortDate(c.lastFeeDate)}; the next one is likely about a year later.</p>}
      {c.catalog && <CatalogSection c={c} k={c.catalog} />}
      {!c.catalog && lookup && (
        <details className="mt-3 rounded-xl border border-line p-3 text-sm" open={lookup.status !== 'none'}>
          <summary className="cursor-pointer font-medium">Card not in the list? Look it up</summary>
          <p className="mt-1 mb-2 text-xs text-muted">Gemini finds the card’s fee, credits and earning rates on the web. You see what it found, with sources, before it’s added.</p>
          <CardLookup accountId={c.accountId} defaultName={c.name} topic={lookupTopic({ accountId: c.accountId })} initial={lookup} geminiReady={geminiReady} />
          {repo && (
            <p className="mt-2 text-xs text-muted">
              Or{' '}
              <a href={cardRequestUrl(repo, c.name)} target="_blank" rel="noreferrer" className="text-accent underline" data-testid="card-request">
                ask for it on the shared card list
              </a>{' '}
              (opens GitHub, with only the card’s name filled in; fix it if the bank’s name for it isn’t the card’s).
            </p>
          )}
        </details>
      )}

      {(c.benefitTypes.length > 0 || c.spendingCents > 0) && (
        <details className="mt-3 rounded-xl border border-line p-3 text-sm">
          <summary className="cursor-pointer font-medium">{c.catalog ? 'Card benefit transactions' : 'Where the benefits came from'}</summary>
          {c.benefitTypes.length > 0 ? (
            <ul className="mt-2 space-y-1">
              {c.benefitTypes.map((t) => (
                <li key={t.name} className="flex justify-between gap-3">
                  <span className="min-w-0 break-words">{t.name}</span>
                  <Money cents={t.cents} className="shrink-0" />
                </li>
              ))}
            </ul>
          ) : (
            <p className="mt-2 text-muted">No benefits paid to this card in the last 12 months.</p>
          )}
          {c.credits.length > 0 && (
            <>
              <p className="mt-3 text-xs font-semibold text-muted">By description</p>
              <ul className="mt-1 space-y-1">
                {c.credits.map((l) => (
                  <li key={l.name} className="flex justify-between gap-3">
                    <span className="min-w-0 break-words">
                      {l.name}
                      {l.count > 1 && <span className="text-muted"> · {l.count}×</span>}
                    </span>
                    <Money cents={l.cents} className="shrink-0" />
                  </li>
                ))}
              </ul>
            </>
          )}
          {c.spendingCents > 0 && (
            <p className="mt-3 text-xs text-muted">
              {money(c.spendingCents)} spent on this card
              {c.spendingCategories.length > 0 && `, mostly ${c.spendingCategories.slice(0, 3).map((s) => s.name).join(', ')}`}.
            </p>
          )}
        </details>
      )}
    </Card>
  );
}

export default async function CardsPage() {
  await requireUser();
  if (!(await myFeatures()).has('cardReview')) return <FeatureOff feature="cardReview" />;
  const db = await getDb();
  const review = await cardReview(db, todayIso());
  const cards = review.cards.filter(cardHasActivity);
  const prompt = buildCardPrompt(review);
  const geminiReady = geminiConfigured();
  const initial = prompt && geminiReady ? await cardAdviceState(db, prompt) : null;
  const withFee = cards.filter((c) => c.feeCents > 0);
  const warnings = cardWarnings(review, todayIso());
  const repo = cardDataRepo();
  const [{ info }, updates, feed] = await Promise.all([listCardProducts(db), pendingCardUpdates(db), sharedCardFeedState(db)]);
  const options: Options = [...info.values()].map((p) => ({ key: p.key, name: p.name })).sort((a, b) => a.name.localeCompare(b.name));
  // Any card Tally doesn't know yet can be looked up.
  const lookups = new Map<number, LookupState>();
  for (const c of cards) {
    if (!c.catalog) lookups.set(c.accountId, await lookupState(db, lookupTopic({ accountId: c.accountId })));
  }

  return (
    <div className="space-y-4">
      <Link href="/accounts" className="inline-flex min-h-11 items-center gap-1 text-sm text-muted hover:text-ink">
        <ArrowLeft className="size-4" aria-hidden /> Accounts
      </Link>
      <PageHeader
        title="Card fees vs. benefits"
        subtitle={`Last 12 months (${longDate(review.from)} – ${longDate(review.to)}): annual fees next to the statement credits, points, cash back and bonuses each card paid back`}
      />

      {cards.length === 0 ? (
        <Card>
          <Empty>No credit card has fees, benefits or spending in the last 12 months.</Empty>
        </Card>
      ) : (
        <>
          {withFee.length > 0 && (
            <div className="hero-card rounded-2xl p-4" data-testid="card-totals">
              <p className="text-xs font-semibold opacity-80">All cards with a fee</p>
              <p className="mt-1 text-sm">
                {money(review.totals.feeCents)} in fees · {money(review.totals.benefitsCents)} back in benefits
              </p>
              <Money cents={review.totals.netCents} signed className={`mt-1 block text-2xl font-bold ${review.totals.netCents >= 0 ? 'text-pos' : 'text-neg'}`} />
              <p className="mt-0.5 text-[11px] text-muted">
                {withFee.filter((c) => c.verdict === 'covered').length} of {withFee.length} card{withFee.length === 1 ? '' : 's'} paid for {withFee.length === 1 ? 'itself' : 'themselves'}
              </p>
            </div>
          )}
          <UpdatesToReview updates={updates} />
          <WatchOut warnings={warnings} />
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            {cards.map((c) => (
              <CardRow key={c.accountId} c={c} options={options} lookup={lookups.get(c.accountId) ?? null} geminiReady={geminiReady} repo={repo} />
            ))}
          </div>
          {review.elsewhereCents > 0 && (
            <p className="text-xs text-muted">
              {money(review.elsewhereCents)} more in card benefits landed in other accounts (cash back to checking, for example), so it isn’t counted toward one card.
            </p>
          )}
          <p className="text-xs text-muted">
            For a card Tally knows (pick it under the card’s name), value = its credits found in your transactions, perks you say you use, anniversary points and an estimate of the rewards earned on spending. A fee is any charge on the card that reads like an annual or membership fee (“No fee seen” can also mean the fee was charged more than 12 months ago or under another name, such as a plain “American Express” row from a report); for other cards, benefits are the transactions filed under Card benefits (the same ones Cash flow counts), so points not redeemed yet don’t show up.
          </p>
          <SharedListSection repo={repo} feed={feed} />
          {prompt && (
            <Card title="Ideas to get more from your cards">
              <CardAdvice prompt={prompt} geminiReady={geminiReady} dailyLimit={AI_DAILY_LIMIT} initial={initial} />
            </Card>
          )}
        </>
      )}
    </div>
  );
}
