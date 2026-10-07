import type { Metadata, Viewport } from 'next';

import { AuthProvider } from '@/components/auth-provider';
import { PlayerProvider } from '@/components/player-provider';
import { SiteHeader } from '@/components/site-header';
import { ToastProvider } from '@/components/toast-provider';

import './globals.css';

const APP_NAME = process.env.NEXT_PUBLIC_APP_NAME ?? 'Wiki Masters: English';

export const metadata: Metadata = {
  title: {
    default: APP_NAME,
    template: `%s · ${APP_NAME}`,
  },
  description:
    'A collectible trading card game generated from English Wikipedia. Rarity comes from real pageviews, ATK from article length, DEF from sourcing.',
  applicationName: APP_NAME,
  openGraph: {
    title: APP_NAME,
    description: 'Collect, trade and battle with cards made from Wikipedia articles.',
    type: 'website',
    siteName: APP_NAME,
    locale: 'en_US',
  },
  twitter: {
    card: 'summary',
    title: APP_NAME,
    description: 'Collect, trade and battle with cards made from Wikipedia articles.',
  },
};

export const viewport: Viewport = {
  themeColor: '#0b1220',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body className="min-h-screen font-sans">
        {/*
          AuthProvider must wrap PlayerProvider: the latter reads the session to
          decide whether to fetch a balance at all.
        */}
        {/*
          The providers must wrap the *entire* body, not just the header.

          Wrapping only `<SiteHeader />` left `{children}` outside the
          `SessionProvider`, so `useSession()` returned `undefined` in
          `CollectionView` and `PackPurchasePanel` — a runtime crash, caught
          here by prerendering `/collection`.
        */}
        <AuthProvider>
          <PlayerProvider>
            <ToastProvider>
              <SiteHeader />

              <main className="mx-auto w-full max-w-7xl px-4 pb-16 pt-8 sm:px-6 lg:px-8">
                {children}
              </main>

              <footer className="border-t border-surface-border py-8">
                <div className="mx-auto w-full max-w-7xl px-4 text-xs text-slate-500 sm:px-6 lg:px-8">
                  <p>
                    Card data derived from{' '}
                    <a
                      href="https://en.wikipedia.org"
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-slate-400 underline underline-offset-2 hover:text-blue-400"
                    >
                      English Wikipedia
                    </a>{' '}
                    via the Wikimedia APIs. Article content and images are licensed by their
                    respective authors under CC BY-SA 4.0.
                  </p>
                </div>
              </footer>
            </ToastProvider>
          </PlayerProvider>
        </AuthProvider>
      </body>
    </html>
  );
}
