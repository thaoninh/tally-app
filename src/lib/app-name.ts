/**
 * The app's name. Installer copies (bug #34) pick their own on Setup or in Settings → Name and
 * icon (saved as APP_NAME); everyone else's is Tally.
 */
export const DEFAULT_APP_NAME = 'Tally';

export const appName = (env: Record<string, string | undefined> = process.env): string =>
  (env.APP_NAME ?? '').trim() || DEFAULT_APP_NAME;
