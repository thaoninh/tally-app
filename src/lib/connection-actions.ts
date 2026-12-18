import { typeToConfirmFor } from './type-to-confirm';

/** What the confirm window says before each Connections button on Accounts does anything (bug #27). */
export type ConnectionAction = 'update' | 'reconnect' | 'remove';

export interface ConnectionConfirm {
  /** Short name for the button (its label on wide screens, aria-label everywhere). */
  label: string;
  title: string;
  body: string[];
  confirmLabel: string;
  danger: boolean;
  /** Text to type before the button works: only for removing, which can't be undone. */
  typeToConfirm?: string;
}

export function connectionConfirm(action: ConnectionAction, institution: string): ConnectionConfirm {
  switch (action) {
    case 'update':
      return {
        label: 'Update sharing',
        title: `Update ${institution} connection?`,
        body: [
          `Plaid opens so you can choose which ${institution} accounts Tally can see, or sign in again.`,
          'This keeps the same connection and does not use up another Plaid connection.',
        ],
        confirmLabel: 'Update connection',
        danger: false,
      };
    case 'reconnect':
      return {
        label: 'Reconnect',
        title: `Reconnect ${institution}?`,
        body: [
          `Plaid opens so you can sign in to ${institution} again.`,
          'This keeps the same connection and does not use up another Plaid connection.',
        ],
        confirmLabel: 'Reconnect',
        danger: false,
      };
    case 'remove':
      return {
        label: 'Remove connection',
        title: `Remove ${institution} connection?`,
        body: [
          'Tally stops getting new data from it. Your past transactions stay.',
          `A removed connection can't be turned back on. To get ${institution} back later you have to add it again from scratch.`,
          "Adding it again counts as a new connection toward your Plaid connection limit (Plaid's free plan allows a fixed number in total).",
          'If the bank only asks you to sign in again, cancel and use Update or Reconnect instead.',
        ],
        confirmLabel: 'Remove connection',
        danger: true,
        typeToConfirm: typeToConfirmFor(institution),
      };
  }
}
