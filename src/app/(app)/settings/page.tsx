import Link from 'next/link';
import { ReportBugButton } from '@/components/BugReports';
import {
  AddCategoryForm,
  CategoryEditor,
  PhoneNumberForm,
  PropertySettings,
  RuleList,
  SignOutButton,
} from '@/components/SettingsForms';
import { buttonClass, PageHeader, Section } from '@/components/ui';
import { getDb } from '@/db';
import { googleLoginEnabled, household, requireUser } from '@/server/auth';
import { listCategories, listRules, type CategoryRow } from '@/server/data';
import { childrenOf, isTopLevelChoice, propertiesOf } from '@/lib/categories';
import { recentEvents } from '@/server/events';
import { RecentProblems } from '@/components/RecentProblems';
import { problemView } from '@/lib/friendly-error';
import { getNotificationPrefs, getPhoneNumber, getThemeChoice } from '@/server/mutations';
import { vapidPublicKey } from '@/server/notify';
import { NotificationSettings } from '@/components/NotificationSettings';
import { PasskeySettings } from '@/components/PasskeySettings';
import { FeatureSettings } from '@/components/FeatureSettings';
import { ThemeSettings } from '@/components/ThemeSettings';
import { featureBlock, offeredFeatures } from '@/lib/features';
import { featureSetup } from '@/server/feature-setup';
import { themeLabel } from '@/lib/themes';
import { myFeatures } from '@/server/features';
import { HouseholdSettings, IdentitySettings } from '@/components/SelfHostSettings';
import { appName } from '@/lib/app-name';
import { iconLookFrom } from '@/lib/app-icon';
import { isSetInEnvironment } from '@/server/app-config';
import { isSelfHosted } from '@/server/setup-key';
import { OpenOnHash } from '@/components/OpenOnHash';

export const metadata = { title: 'Settings' };

const SECTIONS: { title: string; hint: string; filter: (c: CategoryRow) => boolean }[] = [
  { title: 'Income', hint: 'Set the area to Job, Business or Credit card benefits so reports split it.', filter: (c) => isTopLevelChoice(c) && c.kind === 'income' },
  { title: 'Spending', hint: 'Business spending is reported apart from personal spending.', filter: (c) => isTopLevelChoice(c) && c.kind === 'expense' },
  { title: 'Not income or spending', hint: 'Moving money between your own accounts. Left out of all totals.', filter: (c) => c.kind === 'transfer' },
];

export default async function SettingsPage({ searchParams }: { searchParams: Promise<{ passkey?: string }> }) {
  const justConfirmed = (await searchParams).passkey === 'setup';
  const user = await requireUser();
  const db = await getDb();
  const [categories, rules, phone, prefs, events, features, { theme, appIcon }] = await Promise.all([
    listCategories(db),
    listRules(db),
    getPhoneNumber(db, user.id),
    getNotificationPrefs(db, user.id),
    recentEvents(db, 15),
    myFeatures(),
    getThemeChoice(db, user.id),
  ]);
  const setup = featureSetup();
  const offered = offeredFeatures(setup);
  return (
    <>
      <PageHeader
        title="Settings"
        subtitle={
          <>
            Signed in as {user.email}
            <span className="block text-xs">Changes save as you make them; a “Saved” note confirms each one.</span>
          </>
        }
        actions={<SignOutButton />}
      />
      <OpenOnHash />
      <div className="space-y-3">
        {isSelfHosted() && (
          <>
            <Link href="/getting-started" className="card flex min-h-11 items-center justify-between p-4 text-sm font-medium sm:px-5">
              Getting started: setup steps and what this app can do
              <span className="text-accent">Open</span>
            </Link>
            <div id="app-icon" className="scroll-mt-20">
              <Section title="Name and icon" color="#8b5cf6" hint={appName()}>
                {(() => {
                  const look = iconLookFrom(process.env, appName());
                  return <IdentitySettings name={appName()} style={look.style} color={look.color} hasImage={Boolean(look.image)} />;
                })()}
              </Section>
            </div>
          </>
        )}
        <div id="features" className="scroll-mt-20">
          <Section title="Features" color="var(--color-accent)" hint={`${features.size} of ${offered.length} on · ${themeLabel(theme)} theme`}>
            <div className="mb-4 border-b border-line pb-4">
              <ThemeSettings theme={theme} appIcon={appIcon} />
            </div>
            <p className="mb-3 text-sm text-muted">
              Turn off the parts of Tally you don&apos;t use, and they leave your menus and pages. Nothing is
              deleted, and you can turn them back on here any time. These choices are yours alone.
            </p>
            <FeatureSettings
              enabled={[...features]}
              features={offered.map((f) => ({ key: f.key, label: f.label, hint: f.hint, needsGemini: featureBlock(f, setup) === 'needs-gemini' }))}
              geminiHelp={isSelfHosted() ? { href: '/getting-started#gemini', label: 'Add a Gemini key in Getting started' } : null}
            />
          </Section>
        </div>
        <div id="passkey" className="scroll-mt-20">
          <Section title="Face ID and fingerprint" color="#6366f1" hint="Sign in without Google" defaultOpen={justConfirmed}>
            <p className="mb-3 text-sm text-muted">
              Sign in with Face ID, Touch ID or your fingerprint instead of Google. Set it up once on each phone
              or computer you use. Your fingerprint and face never leave the device; Tally only keeps a key that
              proves it is you.
            </p>
            <PasskeySettings google={googleLoginEnabled()} justConfirmed={justConfirmed} />
          </Section>
        </div>
        <div id="notifications" className="scroll-mt-20">
        <Section title="Notifications" color="#f59e0b" hint="Alerts and the week-ahead preview">
          <p className="mb-3 text-sm text-muted">
            Get a notification on this phone or computer after Tally refreshes, and a preview of the week ahead
            on Sundays. Choose what is worth hearing about; these choices are yours and apply to all your
            devices. Every notification is also kept in Notifications in the app.
          </p>
          <NotificationSettings publicKey={vapidPublicKey()} prefs={prefs} />
        </Section>
        </div>
        {features.has('bugReports') && (
          <Section title="Bug reports" color="#ef4444" hint="Report something broken" action={<Link href="/bugs" className="text-sm font-medium text-accent">See all</Link>}>
            <p className="mb-3 text-sm text-muted">
              Something broken? Report it with a description and a screenshot. Each report gets a command to paste
              into a coding agent to fix it.
            </p>
            <div className="w-44">
              <ReportBugButton />
            </div>
          </Section>
        )}
        <Section title="Your phone number" color="#0ea5e9" hint={phone ? 'Saved' : 'Not set'}>
          <p className="mb-3 text-sm text-muted">
            Optional. When you connect a bank, Tally passes this to Plaid so it can recognize you and
            skip asking for your number; it may text you a code instead. It's only used for that, it's
            saved for you alone, and you can remove it any time. Leave it empty to keep choosing
            “Continue as guest” in Plaid.
          </p>
          <PhoneNumberForm saved={phone} />
        </Section>
        <Section title="Business investment" color="#10b981" hint={`${propertiesOf(categories).length} propert${propertiesOf(categories).length === 1 ? 'y' : 'ies'}`}>
          <p className="mb-3 text-sm text-muted">
            Your investment properties. Each one has its own income and cost types, and Cash flow shows each
            property&apos;s income, costs and net. Rename them to their addresses, and add types as you need them.
          </p>
          <PropertySettings
            properties={propertiesOf(categories).map((property) => ({ property, types: childrenOf(categories, property.id) }))}
          />
        </Section>
        <Section title="Categories" color="#8b5cf6" hint={`${categories.filter((c) => c.kind !== 'group' && c.parentId === null).length} categories`}>
          <div className="mb-5"><AddCategoryForm /></div>
          {SECTIONS.map((section) => (
            <div key={section.title} className="mb-5">
              <h3 className="font-semibold">{section.title}</h3>
              <p className="mb-1 text-xs text-muted">{section.hint}</p>
              <ul className="divide-y divide-line">
                {categories.filter(section.filter).map((c) => <CategoryEditor key={c.id} category={c} />)}
              </ul>
            </div>
          ))}
        </Section>
        <Section title="Rules" color="#14b8a6" hint={`${rules.length} rule${rules.length === 1 ? '' : 's'}`}>
          <p className="mb-3 text-sm text-muted">When a transaction's merchant or description contains the text, it gets the category. Rules never change a category you picked by hand.</p>
          <RuleList rules={rules} categories={categories} />
        </Section>
        <Section title="Recent problems" color="#f97316" hint={events.length === 0 ? 'None recorded' : `${events.length} recent`}>
          {/* Plain words; the technical text stays under Details. Dismiss with Undo (QA 2026-12-18 B8). */}
          <RecentProblems
            items={events.map((e) => {
              const p = problemView(e);
              return {
                id: e.id,
                when: new Intl.DateTimeFormat('en-US', { dateStyle: 'medium', timeStyle: 'short' }).format(e.createdAt),
                area: p.area,
                text: p.text,
                technical: p.technical ?? null,
              };
            })}
          />
        </Section>
        <Section title="Fill gaps from a report" color="#64748b" hint="Add transactions Tally is missing" action={<Link href="/settings/report-gaps" className="text-sm font-medium text-accent">Open</Link>}>
          <p className="text-sm text-muted">
            Add only the transactions Tally is missing (cards Plaid can&apos;t connect, or older dates) from another
            app&apos;s export. Shows a dry run first; filled-in rows are marked “From report”.
          </p>
        </Section>
        <Section title="Export your data" color="#0f766e" hint="CSV and a full backup">
          <p className="mb-3 text-sm text-muted">
            Download every transaction as a spreadsheet, or a backup of your accounts, categories, rules, income,
            mortgages, Forecast plan and transactions. Bank connections and their keys are never included.
          </p>
          <div className="flex flex-wrap gap-2">
            <a href="/api/export/transactions.csv" download className={`${buttonClass.secondary} min-h-11`}>Transactions (CSV)</a>
            <a href="/api/export/backup.json" download className={`${buttonClass.secondary} min-h-11`}>Full backup (JSON)</a>
          </div>
        </Section>
        <div id="household" className="scroll-mt-20">
          {(() => {
            const people = household();
            const fromVercel = isSetInEnvironment('ALLOWED_EMAILS');
            return (
              <Section title="Household" color="#ec4899" hint={`${people.all.length} ${people.all.length === 1 ? 'person' : 'people'} can sign in`}>
                <HouseholdSettings
                  me={user.email.toLowerCase()}
                  fixed={fromVercel ? people.base : null}
                  editable={fromVercel ? people.added : people.all}
                />
              </Section>
            );
          })()}
        </div>
      </div>
    </>
  );
}
