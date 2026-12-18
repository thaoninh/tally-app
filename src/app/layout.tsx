import type { Metadata, Viewport } from 'next';
import { Inter } from 'next/font/google';
import type { ReactNode } from 'react';
import { FeedbackProvider } from '@/components/Feedback';
import { appIdentity } from '@/server/app-identity';
import './globals.css';

const inter = Inter({ subsets: ['latin'], variable: '--font-inter', display: 'swap' });

/** The name in the tab and on the home screen: Tally, or what an installer copy picked (bug #34). */
export async function generateMetadata(): Promise<Metadata> {
  const { name } = await appIdentity();
  return {
    title: { default: name, template: `%s · ${name}` },
    description: 'Household money: accounts, spending, income and investments.',
    applicationName: name,
    appleWebApp: { capable: true, title: name, statusBarStyle: 'default' },
    robots: { index: false, follow: false },
  };
}

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  viewportFit: 'cover',
  themeColor: [
    { media: '(prefers-color-scheme: light)', color: '#f4f5f7' },
    { media: '(prefers-color-scheme: dark)', color: '#0b0f14' },
  ],
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" className={inter.variable}>
      <body className="min-h-dvh font-sans antialiased">
        <FeedbackProvider>{children}</FeedbackProvider>
      </body>
    </html>
  );
}
