import { AMOUNT_TOO_BIG, amountTooBig } from '@/lib/amount-limit';
import { eq } from 'drizzle-orm';
import { INCOME_FREQUENCIES, stoppedPredictions, type IncomeFrequency } from '@/db/schema';
import { addDays, parseDate } from '@/lib/assistant/dates';
import type { Draft } from '@/lib/assistant/draft';
import { bestMatches } from '@/lib/assistant/match';
import { FREQUENCY_LABELS, incomeDates } from '@/lib/income';
import { longDate, money } from '@/lib/format';
import { createIncomeSource, deleteIncomeSource, listIncomeSources, setIncomeSourceEnabled, updateIncomeSource, type IncomeInput, type IncomeSourceRow } from '../income';
import { listStoppedPredictions, resumePrediction, stopPrediction, upcomingPredictions } from '../predictions';
import { categoryGroups, categoryName, paycheckId, resolveCategory, signedMoney } from './shared';
import { notReady, type Line, type Proposal, type Tool } from './types';

const ISO = /^\d{4}-\d{2}-\d{2}$/;
const frequencyOptions = INCOME_FREQUENCIES.map((value) => ({ value, label: FREQUENCY_LABELS[value] }));
const every = (f: IncomeFrequency) => FREQUENCY_LABELS[f].toLowerCase();

/* ---------- New recurring income ---------- */

type AddDraft = Extract<Draft, { tool: 'addIncomeSource' }>;

export const addIncomeSource: Tool<AddDraft, IncomeInput> = {
  async resolve(ctx, d, ch) {
    const warnings: string[] = [];
    const amountCents = ch.amountCents ?? d.amountCents ?? null;
    const frequency = ch.frequency ?? d.frequency ?? null;
    let start = ch.date && ISO.test(ch.date) ? ch.date : null;
    if (!start && d.startText) {
      start = parseDate(d.startText, ctx.today, 'nearest');
      if (!start) warnings.push(`I couldn't read the date “${d.startText}”. Pick the first deposit below.`);
    }
    if (!start && !d.startText) {
      start = ctx.today;
      warnings.push('No first deposit date was given, so it’s set to today.');
    }
    const end = d.endText ? parseDate(d.endText, ctx.today, 'nearest') : null;
    if (d.endText && !end) warnings.push(`I couldn't read the end date “${d.endText}”, so it has none.`);
    const categoryId = ch.categoryId !== undefined ? ch.categoryId : ((await resolveCategory(ctx, d, 'income')) ?? (await paycheckId(ctx)));
    const name = (ch.description ?? d.name ?? (categoryId !== null ? (await categoryName(ctx, categoryId)) : 'Income')).trim();
    const lines: Line[] = end ? [{ label: 'Last deposit counted', value: longDate(end) }] : [];
    const proposal: Proposal = {
      title: 'Add recurring income',
      lines,
      form: {
        amountCents,
        date: start,
        dateLabel: 'First deposit',
        description: name,
        descriptionLabel: 'Name',
        frequency: { selected: frequency, options: frequencyOptions },
        category: { selected: categoryId, groups: await categoryGroups(ctx, 'income') },
      },
      warnings,
      confirmLabel: 'Add recurring income',
      danger: false,
      ready: true,
    };
    const missing = !amountCents ? 'Enter the amount of each deposit' : amountTooBig(amountCents) ? AMOUNT_TOO_BIG : !frequency ? 'Pick how often it comes' : !start ? 'Pick the first deposit' : end && start && end < start ? 'The end date is before the first deposit' : null;
    if (missing) return { proposal: { ...proposal, ...notReady(missing) } };
    return { proposal, args: { name, amountCents: amountCents!, frequency: frequency!, startDate: start!, endDate: end, categoryId } };
  },
  async apply(ctx, args) {
    const id = await createIncomeSource(ctx.db, args);
    return { result: `Added ${args.name}: ${money(args.amountCents)} ${every(args.frequency)} from ${longDate(args.startDate)}.`, undo: { id } };
  },
  async undo(ctx, data: { id: number }) {
    await deleteIncomeSource(ctx.db, data.id);
    return 'Removed the recurring income.';
  },
};

/* ---------- Change recurring income ---------- */

type EditDraft = Extract<Draft, { tool: 'editIncomeSource' }>;
type Snap = Omit<IncomeInput, 'enabled'> & { enabled: boolean };
type EditArgs = {
  id: number;
  before: Snap;
  /** What changes on this source. */
  patch: Partial<IncomeInput>;
  /** A new amount from a later date: this source ends the day before, and a copy carries on. */
  carryOn: IncomeInput | null;
};

const snapOf = (s: IncomeSourceRow): Snap => ({
  name: s.name,
  amountCents: s.amountCents,
  frequency: s.frequency,
  startDate: s.startDate,
  endDate: s.endDate,
  categoryId: s.categoryId,
  enabled: s.enabled,
});

export const editIncomeSource: Tool<EditDraft, EditArgs> = {
  async resolve(ctx, d, ch) {
    const all = await listIncomeSources(ctx.db);
    if (!all.length) return { reply: { text: 'There’s no recurring income yet. Try “add my paycheck, $4,000 twice a month”.', href: '/income', linkLabel: 'Open Income' } };
    const matches = bestMatches(d.source, all, (s) => [s.name, s.categoryName ?? '', `${s.name} ${s.categoryName ?? ''}`], 0.5);
    if (!matches.length) {
      return { reply: { text: `I couldn't find recurring income called “${d.source}”. You have: ${all.map((s) => s.name).join(', ')}.`, href: '/income', linkLabel: 'Open Income' } };
    }
    const picked = ch.targets?.length ? matches.find((s) => String(s.id) === ch.targets![0]) : matches.length === 1 ? matches[0] : undefined;
    const options = matches.map((s) => ({ key: String(s.id), label: s.name, detail: `${money(s.amountCents)} ${every(s.frequency)}${s.enabled ? '' : ' · paused'}` }));
    const base: Proposal = { title: 'Change recurring income', lines: [], warnings: [], confirmLabel: 'Save change', danger: false, ready: true };
    if (!picked) return { proposal: { ...base, targets: { options, selected: [], multiple: false }, ...notReady('Pick which income') } };
    const before = snapOf(picked);
    const patch: Partial<IncomeInput> = {};
    const lines: Line[] = [{ label: 'Income', value: `${before.name} · ${money(before.amountCents)} ${every(before.frequency)}` }];
    const warnings: string[] = [];
    let carryOn: IncomeInput | null = null;

    if (d.enabled !== undefined && d.enabled !== before.enabled) {
      patch.enabled = d.enabled;
      lines.push({ label: 'Counted', before: before.enabled ? 'On' : 'Paused', value: d.enabled ? 'On' : 'Paused' });
    }
    if (d.name && d.name !== before.name) {
      patch.name = d.name;
      lines.push({ label: 'Name', before: before.name, value: d.name });
    }
    if (d.frequency && d.frequency !== before.frequency) {
      patch.frequency = d.frequency;
      lines.push({ label: 'How often', before: FREQUENCY_LABELS[before.frequency], value: FREQUENCY_LABELS[d.frequency] });
    }
    if (d.categoryId !== undefined || d.category) {
      const id = await resolveCategory(ctx, d, 'income');
      if (id !== null && id !== before.categoryId) {
        patch.categoryId = id;
        lines.push({ label: 'Category', before: await categoryName(ctx, before.categoryId), value: await categoryName(ctx, id) });
      }
    }
    if (d.endText) {
      const end = parseDate(d.endText, ctx.today, 'nearest');
      if (!end) warnings.push(`I couldn't read the end date “${d.endText}”, so it stays.`);
      else if (end < before.startDate) warnings.push('That end date is before the first deposit, so it stays.');
      else if (end !== before.endDate) {
        patch.endDate = end;
        lines.push({ label: 'Last deposit counted', before: before.endDate ? longDate(before.endDate) : 'None', value: longDate(end) });
      }
    }
    if (d.amountCents && d.amountCents !== before.amountCents) {
      const from = d.effectiveText ? parseDate(d.effectiveText, ctx.today, 'nearest') : null;
      if (d.effectiveText && !from) warnings.push(`I couldn't read “${d.effectiveText}”, so the new amount applies to every deposit.`);
      const frequency = patch.frequency ?? before.frequency;
      // The first deposit on or after the new amount's date, on the same schedule.
      const next = from ? incomeDates({ frequency, startDate: before.startDate, endDate: null }, from, addDays(from, 400))[0] : undefined;
      if (from && next && next > before.startDate) {
        const endDate = patch.endDate !== undefined ? patch.endDate : before.endDate;
        carryOn = { name: patch.name ?? before.name, amountCents: d.amountCents, frequency, startDate: next, endDate, categoryId: patch.categoryId ?? before.categoryId, enabled: patch.enabled ?? before.enabled };
        patch.endDate = addDays(next, -1);
        lines.push({ label: `Through ${longDate(addDays(next, -1))}`, value: money(before.amountCents) });
        lines.push({ label: `From ${longDate(next)}`, before: money(before.amountCents), value: money(d.amountCents) });
      } else {
        patch.amountCents = d.amountCents;
        lines.push({ label: 'Each deposit', before: money(before.amountCents), value: money(d.amountCents) });
        warnings.push('This changes earlier estimates too. Say “starting <date>” to keep the old amount before then.');
      }
    }
    if (lines.length === 1) return { reply: { text: 'What should change? For example “my paycheck is now $4,800 starting Jan 1”, “pause Property 2 rent” or “my job ends Mar 31”.' } };
    const targets = matches.length > 1 ? { options, selected: [String(picked.id)], multiple: false } : undefined;
    if (d.amountCents && amountTooBig(d.amountCents)) return { proposal: { ...base, lines, warnings, targets, ...notReady(AMOUNT_TOO_BIG) } };
    return {
      proposal: { ...base, lines, warnings, targets },
      args: { id: picked.id, before, patch, carryOn },
    };
  },
  async apply(ctx, args) {
    await updateIncomeSource(ctx.db, args.id, args.patch);
    if (args.patch.enabled !== undefined) await setIncomeSourceEnabled(ctx.db, args.id, args.patch.enabled, ctx.userId);
    const createdId = args.carryOn ? await createIncomeSource(ctx.db, args.carryOn) : null;
    const result = args.carryOn
      ? `${args.before.name} is ${money(args.carryOn.amountCents)} from ${longDate(args.carryOn.startDate)}.`
      : args.patch.enabled === false
        ? `Paused ${args.before.name}.`
        : `Saved ${args.patch.name ?? args.before.name}.`;
    return { result, undo: { id: args.id, before: args.before, createdId, fields: Object.keys(args.patch) } };
  },
  async undo(ctx, data: { id: number; before: Snap; createdId: number | null; fields?: string[] }) {
    if (data.createdId) await deleteIncomeSource(ctx.db, data.createdId);
    // Only what this change touched: a full snapshot could switch the source back off after someone
    // turned it on since (QA 2026-12-18). Changes saved before `fields` was kept never touch on/off.
    const fields = new Set(data.fields ?? Object.keys(data.before).filter((k) => k !== 'enabled'));
    const { enabled, ...rest } = data.before;
    await updateIncomeSource(ctx.db, data.id, Object.fromEntries(Object.entries(rest).filter(([k]) => fields.has(k))));
    if (fields.has('enabled')) await setIncomeSourceEnabled(ctx.db, data.id, enabled, ctx.userId);
    return 'Put the recurring income back the way it was.';
  },
};

/* ---------- Upcoming: stop or resume a prediction ---------- */

type StopDraft = Extract<Draft, { tool: 'stopUpcoming' }>;
type StopArgs = { key: string; label: string; amountCents: number };

export const stopUpcoming: Tool<StopDraft, StopArgs> = {
  async resolve(ctx, d, ch) {
    const all = await upcomingPredictions(ctx.db, 120, ctx.today);
    const byKey = new Map<string, (typeof all)[number]>();
    for (const p of all) if (!byKey.has(p.key)) byKey.set(p.key, p);
    const matches = bestMatches(d.name, [...byKey.values()], (p) => p.label, 0.5);
    if (!matches.length) return { reply: { text: `I couldn't find “${d.name}” in Upcoming.`, href: '/upcoming', linkLabel: 'Open Upcoming' } };
    const options = matches.map((p) => ({ key: p.key, label: p.label, detail: `Next ${longDate(p.date)}${p.accountName ? ` · ${p.accountName}` : ''}`, amountCents: p.amountCents }));
    const picked = ch.targets?.length ? matches.find((p) => p.key === ch.targets![0]) : matches.length === 1 ? matches[0] : undefined;
    const base: Proposal = { title: 'Stop expecting it', lines: [], warnings: [], confirmLabel: 'Stop expecting it', danger: false, ready: true };
    if (!picked) return { proposal: { ...base, targets: { options, selected: [], multiple: false }, ...notReady('Pick which one') } };
    return {
      proposal: {
        ...base,
        lines: [
          { label: 'Upcoming', value: picked.label },
          { label: 'Next expected', value: `${longDate(picked.date)} · ${picked.approximate ? 'about ' : ''}${signedMoney(picked.amountCents)}` },
        ],
        warnings: picked.source === 'history' ? ['If a new one shows up later, Tally starts expecting it again on its own.'] : [],
        targets: matches.length > 1 ? { options, selected: [picked.key], multiple: false } : undefined,
      },
      args: { key: picked.key, label: picked.label, amountCents: picked.amountCents },
    };
  },
  async apply(ctx, args) {
    await stopPrediction(ctx.db, args, ctx.today);
    return { result: `Stopped expecting ${args.label}.`, undo: { key: args.key } };
  },
  async undo(ctx, data: { key: string }) {
    await resumePrediction(ctx.db, data.key);
    return 'Expecting it again.';
  },
};

type ResumeDraft = Extract<Draft, { tool: 'resumeUpcoming' }>;

export const resumeUpcoming: Tool<ResumeDraft, { key: string }> = {
  async resolve(ctx, d, ch) {
    const all = await listStoppedPredictions(ctx.db);
    const matches = bestMatches(d.name, all, (p) => p.label, 0.5);
    if (!matches.length) return { reply: { text: `Nothing called “${d.name}” is stopped in Upcoming.`, href: '/upcoming', linkLabel: 'Open Upcoming' } };
    const options = matches.map((p) => ({ key: p.key, label: p.label, detail: `Stopped ${longDate(p.stoppedOn)}`, amountCents: p.amountCents }));
    const picked = ch.targets?.length ? matches.find((p) => p.key === ch.targets![0]) : matches.length === 1 ? matches[0] : undefined;
    const base: Proposal = { title: 'Expect it again', lines: [], warnings: [], confirmLabel: 'Expect it again', danger: false, ready: true };
    if (!picked) return { proposal: { ...base, targets: { options, selected: [], multiple: false }, ...notReady('Pick which one') } };
    return {
      proposal: {
        ...base,
        lines: [
          { label: 'Upcoming', value: picked.label },
          { label: 'Stopped', value: longDate(picked.stoppedOn) },
        ],
        targets: matches.length > 1 ? { options, selected: [picked.key], multiple: false } : undefined,
      },
      args: { key: picked.key },
    };
  },
  async apply(ctx, args) {
    const [row] = await ctx.db.select().from(stoppedPredictions).where(eq(stoppedPredictions.key, args.key));
    await resumePrediction(ctx.db, args.key);
    return { result: `Expecting ${row?.label ?? 'it'} again.`, undo: row ? { row: { ...row, createdAt: row.createdAt.toISOString() } } : null };
  },
  async undo(ctx, data: { row: typeof stoppedPredictions.$inferSelect & { createdAt: string } }) {
    await ctx.db.insert(stoppedPredictions).values({ ...data.row, createdAt: new Date(data.row.createdAt) }).onConflictDoNothing();
    return 'Stopped expecting it again.';
  },
};
