import type { Metadata, Viewport } from 'next';
import { DM_Sans, JetBrains_Mono, Nunito, Outfit } from 'next/font/google';

import { AuthProvider } from '@/components/auth-provider';
import { PlayerProvider } from '@/components/player-provider';
import { PresenceBeacon } from '@/components/presence-beacon';
import { ServiceWorkerRegister } from '@/components/service-worker-register';
import { AppShell } from '@/components/app-shell';
import { ThemeProvider } from '@/components/theme-provider';
import { ToastProvider } from '@/components/toast-provider';

import { APP_NAME, APP_SHORT_TAGLINE, APP_TAGLINE } from '@/lib/brand';

import { PriceProvider } from '@/components/price-provider';
import { TagColorProvider } from '@/components/tag-color-provider';
import { AccountSettingsSync } from '@/components/account-settings-sync';
import './globals.css';

// Brand wordmark font (weights 800/900 only), self-hosted by next/font.
const nunito = Nunito({
  subsets: ['latin'],
  weight: ['800', '900'],
  variable: '--font-nunito',
  display: 'swap',
});

// Body copy.
const dmSans = DM_Sans({
  subsets: ['latin'],
  weight: ['400', '500', '600', '700'],
  variable: '--font-dm-sans',
  display: 'swap',
});

// Headings and titles.
const outfit = Outfit({
  subsets: ['latin'],
  weight: ['500', '600', '700'],
  variable: '--font-outfit',
  display: 'swap',
});

// Numbers, counters and prices.
const jetbrainsMono = JetBrains_Mono({
  subsets: ['latin'],
  weight: ['400', '500', '600'],
  variable: '--font-jetbrains-mono',
  display: 'swap',
});

const DISPLAY_NAME = process.env.NEXT_PUBLIC_APP_NAME ?? APP_NAME;

export const metadata: Metadata = {
  title: {
    default: DISPLAY_NAME,
    template: `%s · ${DISPLAY_NAME}`,
  },
  description: APP_TAGLINE,
  applicationName: DISPLAY_NAME,
  // Version the manifest URL so installed shortcuts re-read the current icon.
  manifest: '/manifest.webmanifest?v=2',
  appleWebApp: {
    capable: true,
    statusBarStyle: 'black-translucent',
  },
  icons: {
    icon: [
      { url: '/icons/icon-192.png?v=2', sizes: '192x192', type: 'image/png' },
      { url: '/icons/icon-512.png?v=2', sizes: '512x512', type: 'image/png' },
      {
        url: '/brand/mark-13a-light.svg',
        type: 'image/svg+xml',
        sizes: 'any',
        media: '(prefers-color-scheme: light)',
      },
      {
        url: '/brand/mark-13a-dark.svg',
        type: 'image/svg+xml',
        sizes: 'any',
        media: '(prefers-color-scheme: dark)',
      },
    ],
    apple: [{ url: '/icons/icon-180.png?v=2', sizes: '180x180', type: 'image/png' }],
  },
  openGraph: {
    title: DISPLAY_NAME,
    description: APP_SHORT_TAGLINE,
    type: 'website',
    siteName: DISPLAY_NAME,
    locale: 'en_US',
  },
  twitter: {
    card: 'summary',
    title: DISPLAY_NAME,
    description: APP_SHORT_TAGLINE,
  },
};

export const viewport: Viewport = {
  // Matches the canvas gradient's mid-tone in each theme (see globals.css).
  themeColor: [
    { media: '(prefers-color-scheme: light)', color: '#e2e8fb' },
    { media: '(prefers-color-scheme: dark)', color: '#2a3036' },
  ],
  // Edge-to-edge on notched phones: content extends under the notch and
  // home indicator, so the shell pads its bars with safe-area insets.
  // Pinch-zoom stays enabled on purpose (blocking it is an a11y problem).
  viewportFit: 'cover',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html
      lang="en"
      className={`${nunito.variable} ${dmSans.variable} ${outfit.variable} ${jetbrainsMono.variable}`}
    >
      <body className="min-h-screen font-sans">
        {/*
          AuthProvider must wrap PlayerProvider: the latter reads the session to
          decide whether to fetch a balance at all.
        */}
        {/*
          The providers must wrap the *entire* body, not just the sidebar.

          Wrapping only the sidebar would leave `{children}` outside the
          `SessionProvider`, so `useSession()` returned `undefined` in
          `CollectionView` and `PackPurchasePanel` - a runtime crash, caught
          here by prerendering `/collection`.
        */}
        <AuthProvider>
          <PlayerProvider>
            <ToastProvider>
              <ThemeProvider>
                <PresenceBeacon />
                <ServiceWorkerRegister />
                <AccountSettingsSync />
                <TagColorProvider>
                  <PriceProvider>
                    <AppShell>{children}</AppShell>
                  </PriceProvider>
                </TagColorProvider>
              </ThemeProvider>
            </ToastProvider>
          </PlayerProvider>
        </AuthProvider>
      </body>
    </html>
  );
}
