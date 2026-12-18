/**
 * An account row's action: at least 44×44 with its icon and a short word (QA 2026-12-18: bare icons
 * nobody could read). The word sits under the icon at every width: beside it, account names were cut
 * short in the laptop's two-column cards. The word is part of each button's aria-label, so voice
 * control finds it by what it shows.
 * Plain (not a client module) so the server-rendered Accounts page can use it for its Import link.
 */
export const rowAction =
  'inline-flex min-h-11 min-w-11 shrink-0 flex-col items-center justify-center gap-0.5 rounded-xl px-1.5 text-[11px] font-medium leading-none text-muted transition hover:bg-surface-2 hover:text-ink disabled:opacity-50';
