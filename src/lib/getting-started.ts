/**
 * The Getting started checklist a copy made with the installer shows after Setup (bug #34): every
 * step a person still has to do themselves, with direct links (opened in a new tab), how long each
 * takes, and whether it's done. Progress is saved in the app's own database, so it carries over to
 * any device. Some steps tick themselves (a bank connected, Face ID set up); the rest have a Done
 * button.
 */

export type StepKey =
  | 'plaid-keys'
  | 'plaid-profile'
  | 'plaid-redirect'
  | 'first-bank'
  | 'household'
  | 'passkey'
  | 'phone'
  | 'notifications'
  | 'gemini'
  | 'google'
  | 'icon';

export type StepStatus = 'todo' | 'waiting' | 'done';

export type StepLink = { label: string; href: string };

export type Step = {
  key: StepKey;
  title: string;
  /** About how many minutes of the person's own time it takes. */
  minutes: number;
  optional: boolean;
  /** Ticks itself from the app's data; otherwise the person taps Done. */
  auto: boolean;
  what: string;
  links: StepLink[];
};

/** Plaid's dashboard pages. Each opens in a new tab so the checklist stays open. */
export const PLAID = {
  signup: 'https://dashboard.plaid.com/signup',
  keys: 'https://dashboard.plaid.com/developers/keys',
  /** The free trial's form ("Try for free"): real banks, 10 connections, Transactions and Investments included. */
  trial: 'https://dashboard.plaid.com/trial-plan',
  companyProfile: 'https://dashboard.plaid.com/settings/company/profile',
  appProfile: 'https://dashboard.plaid.com/settings/company/app-branding',
  redirectUris: 'https://dashboard.plaid.com/developers/api',
} as const;

export const GOOGLE = {
  newProject: 'https://console.cloud.google.com/projectcreate',
  branding: 'https://console.cloud.google.com/auth/branding',
  audience: 'https://console.cloud.google.com/auth/audience',
  newClient: 'https://console.cloud.google.com/auth/clients/create',
  geminiKey: 'https://aistudio.google.com/apikey',
} as const;

export const STEPS: Step[] = [
  {
    key: 'plaid-keys',
    title: 'Paste your Plaid keys',
    minutes: 3,
    optional: false,
    auto: true,
    what:
      'Plaid is how your app reads your banks. On Plaid’s Keys page, copy your client_id and your Production secret and paste them below. The Production secret appears once Plaid approves your free trial (step 1 of the install page; most are approved right away). Not approved yet? Paste the Sandbox secret for now and come back when Plaid emails you. Haven’t asked yet? On Plaid’s home page click “Try for free” and fill in the form: there are no products to pick.',
    links: [
      { label: 'Plaid: Keys', href: PLAID.keys },
      { label: 'Plaid: free trial form', href: PLAID.trial },
    ],
  },
  {
    key: 'plaid-profile',
    title: 'Fill in Plaid’s company and app profile',
    minutes: 10,
    optional: false,
    auto: false,
    what:
      'Banks that sign you in on their own website (Chase, Capital One, Schwab and others) only connect once these two pages are filled in. For a household app, your own name and “personal budgeting for my household” are fine.',
    links: [
      { label: 'Plaid: Company profile', href: PLAID.companyProfile },
      { label: 'Plaid: Application profile', href: PLAID.appProfile },
    ],
  },
  {
    key: 'plaid-redirect',
    title: 'Add your app’s address to Plaid',
    minutes: 2,
    optional: false,
    auto: false,
    what:
      'Banks that sign you in on their own website send you back to this address. On Plaid’s API page, under Allowed redirect URIs, add it exactly as shown and save.',
    links: [{ label: 'Plaid: Allowed redirect URIs', href: PLAID.redirectUris }],
  },
  {
    key: 'first-bank',
    title: 'Connect your first bank',
    minutes: 3,
    optional: false,
    auto: true,
    what:
      'On Accounts, tap Connect and sign in to your bank in Plaid’s window. Your app brings in up to two years of history, then keeps it up to date by itself. Each bank, card or brokerage you connect counts toward Plaid’s free limit.',
    links: [{ label: 'Open Accounts', href: '/accounts' }],
  },
  {
    key: 'household',
    title: 'Add the people in your household',
    minutes: 2,
    optional: false,
    auto: false,
    what:
      'Only the emails on your household list can sign in. Each person makes their own password on the sign-in page and keeps their own settings; the money is shared. Just you? Tap Done.',
    links: [{ label: 'Settings → Household', href: '/settings#household' }],
  },
  {
    key: 'passkey',
    title: 'Turn on Face ID or fingerprint sign-in',
    minutes: 1,
    optional: false,
    auto: true,
    what: 'Do this on each phone or computer you use, so you never type your password there again.',
    links: [{ label: 'Settings → Face ID', href: '/settings?passkey=setup#passkey' }],
  },
  {
    key: 'phone',
    title: 'Put it on your phone’s home screen',
    minutes: 2,
    optional: false,
    auto: false,
    what:
      'Open your app’s address on your phone in Safari (iPhone) or Chrome (Android), tap Share or the ⋮ menu, then “Add to Home Screen”. It then opens like an app.',
    links: [],
  },
  {
    key: 'notifications',
    title: 'Turn on notifications',
    minutes: 1,
    optional: false,
    auto: true,
    what: 'Large charges, new transactions, connections that need you, and Sunday’s week ahead. On an iPhone, do this from the home-screen app.',
    links: [{ label: 'Settings → Notifications', href: '/settings#notifications' }],
  },
  {
    key: 'gemini',
    title: 'Add a free Gemini key (optional)',
    minutes: 2,
    optional: true,
    auto: true,
    what:
      'Turns on the AI parts: Cash flow ideas, the News briefing, reading receipts and card lookups, and lets you turn on Ask Tally and the Tally agent in Settings → Features (they can’t be turned on without a key). Needs a Google account. Google’s free plan is enough; without it, the other AI parts offer a prompt to copy into any AI app.',
    links: [{ label: 'Google AI Studio: API keys', href: GOOGLE.geminiKey }],
  },
  {
    key: 'google',
    title: 'Add “Sign in with Google” (optional)',
    minutes: 15,
    optional: true,
    auto: true,
    what:
      'Lets your household sign in with their Google account instead of a password. You make your own sign-in setup in Google’s console (free), then paste its two values below.',
    links: [
      { label: '1. New Google Cloud project', href: GOOGLE.newProject },
      { label: '2. Branding (app name, your email)', href: GOOGLE.branding },
      { label: '3. Audience: Publish app', href: GOOGLE.audience },
      { label: '4. Create OAuth client', href: GOOGLE.newClient },
    ],
  },
  {
    key: 'icon',
    title: 'Pick your app’s name and icon (optional)',
    minutes: 2,
    optional: true,
    auto: false,
    what:
      'Choose a color and either tally marks, your app’s first letter or your own picture. A phone that already has the app on its home screen keeps the old icon until you add it again.',
    links: [{ label: 'Settings → Name and icon', href: '/settings#app-icon' }],
  },
];

/** Opens in a new tab: every link that leaves the app. Links inside the app stay in this tab. */
export const isExternal = (href: string): boolean => /^https?:\/\//.test(href);

export type ChecklistFacts = {
  plaidKeys: 'none' | 'sandbox' | 'production';
  banks: number;
  householdEmails: number;
  hasPasskey: boolean;
  hasPush: boolean;
  gemini: boolean;
  google: boolean;
  /** Steps the person ticked themselves, with when. */
  marked: Partial<Record<StepKey, string>>;
};

export function stepStatus(key: StepKey, f: ChecklistFacts): StepStatus {
  const marked = Boolean(f.marked[key]);
  switch (key) {
    case 'plaid-keys':
      return f.plaidKeys === 'production' ? 'done' : f.plaidKeys === 'sandbox' ? 'waiting' : 'todo';
    case 'first-bank':
      return f.banks > 0 ? 'done' : f.plaidKeys === 'sandbox' ? 'waiting' : 'todo';
    case 'household':
      return marked || f.householdEmails > 1 ? 'done' : 'todo';
    case 'passkey':
      return f.hasPasskey || marked ? 'done' : 'todo';
    case 'notifications':
      return f.hasPush || marked ? 'done' : 'todo';
    case 'gemini':
      return f.gemini || marked ? 'done' : 'todo';
    case 'google':
      return f.google || marked ? 'done' : 'todo';
    default:
      return marked ? 'done' : 'todo';
  }
}

export type Checklist = {
  steps: (Step & { status: StepStatus })[];
  /** Required steps not done yet, and their minutes. */
  left: number;
  minutesLeft: number;
  optionalMinutesLeft: number;
  /** Every required step is done. */
  complete: boolean;
};

export function checklist(f: ChecklistFacts): Checklist {
  const steps = STEPS.map((s) => ({ ...s, status: stepStatus(s.key, f) }));
  const open = steps.filter((s) => s.status !== 'done');
  const required = open.filter((s) => !s.optional);
  return {
    steps,
    left: required.length,
    minutesLeft: required.reduce((sum, s) => sum + s.minutes, 0),
    optionalMinutesLeft: open.filter((s) => s.optional).reduce((sum, s) => sum + s.minutes, 0),
    complete: required.length === 0,
  };
}

/** "about 25 min", "about 1 hr 10 min". */
export function aboutMinutes(minutes: number): string {
  if (minutes <= 0) return 'nothing left';
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return `about ${h ? `${h} hr${m ? ` ${m} min` : ''}` : `${m} min`}`;
}

/** The household list: lower-case, no repeats, only things that look like an email. */
export function parseEmails(text: string): { emails: string[]; bad: string[] } {
  const parts = text
    .split(/[\s,;]+/)
    .map((p) => p.trim().toLowerCase())
    .filter(Boolean);
  const emails: string[] = [];
  const bad: string[] = [];
  for (const p of parts) {
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(p)) bad.push(p);
    else if (!emails.includes(p)) emails.push(p);
  }
  return { emails, bad };
}

/** A name for the app: 1–30 characters, no angle brackets. Empty means "Tally". */
export function cleanAppName(raw: string): string {
  const name = raw.replace(/[<>]/g, '').replace(/\s+/g, ' ').trim().slice(0, 30);
  return name || 'Tally';
}
