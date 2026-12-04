import type { Db } from '@/db';
import type { IncomeFrequency } from '@/db/schema';
import type { Draft, ToolName } from '@/lib/assistant/draft';

/** Who is asking and when; lookups made while working out one card are kept in `memo`. */
export type Ctx = { db: Db; userId: string; today: string; memo: Map<string, Promise<unknown>> };

export type CategoryGroups = { area: string; options: { id: number; label: string }[] }[];

/**
 * What the person changed on a card before confirming. Everything is checked again on the server:
 * a target must be one the card offered, an account one that takes hand entries, and so on.
 */
export type Choices = {
  /** Which of the offered rows: transaction ids, income source ids or Upcoming keys, as text. */
  targets?: string[];
  /** For a change to every match: the ones unticked on the card. */
  exclude?: string[];
  kind?: 'income' | 'expense';
  amountCents?: number;
  date?: string;
  description?: string;
  accountId?: number;
  categoryId?: number | null;
  frequency?: IncomeFrequency;
};

export type Line = { label: string; value: string; before?: string; tone?: 'pos' | 'neg' };

/** A card to confirm. Nothing has changed yet. */
export type Proposal = {
  title: string;
  lines: Line[];
  /** Fields the person can change on the card (adding an entry or recurring income). */
  form?: {
    kind?: 'income' | 'expense' | null;
    kindEditable?: boolean;
    amountCents?: number | null;
    date?: string | null;
    dateLabel?: string;
    description?: string;
    descriptionLabel?: string;
    account?: { selected: number | null; options: { id: number; label: string }[] };
    category?: { selected: number | null; groups: CategoryGroups; byKind?: { income: CategoryGroups; expense: CategoryGroups } };
    frequency?: { selected: IncomeFrequency | null; options: { value: IncomeFrequency; label: string }[] };
  };
  /**
   * Rows the request could mean. With `multiple`, every selected one changes; otherwise one must be
   * picked, and the card is worked out again for it (`refine`).
   */
  targets?: {
    options: { key: string; label: string; detail: string; amountCents?: number }[];
    selected: string[];
    multiple: boolean;
    /** More matched than are listed; they're all included. */
    hidden?: number;
  };
  warnings: string[];
  confirmLabel: string;
  danger: boolean;
  /** False while something still has to be picked or filled in; `missing` says what. */
  ready: boolean;
  missing?: string;
};

export type Reply = { text: string; href?: string; linkLabel?: string };

export type Card =
  | { requestId: number; tool: Exclude<ToolName, 'reply'>; proposal: Proposal }
  | { requestId: number; tool: 'reply' | Exclude<ToolName, 'reply'>; reply: Reply };

export type Resolved<A> = { proposal: Proposal; args?: A } | { reply: Reply };

export type Applied = { result: string; undo: unknown | null; followUp?: 'receipts' };

export type Tool<D extends Draft, A> = {
  resolve(ctx: Ctx, draft: D, choices: Choices): Promise<Resolved<A>>;
  apply(ctx: Ctx, args: A): Promise<Applied>;
  undo?(ctx: Ctx, data: never): Promise<string>;
};

export const notReady = (missing: string) => ({ ready: false as const, missing });
