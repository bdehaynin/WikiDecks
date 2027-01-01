import type { Metadata, Viewport } from 'next';
import { preload } from 'react-dom';

import { AuthProvider } from '@/components/auth-provider';
import { OfflineGuard } from '@/components/offline-guard';
import { PlayerProvider } from '@/components/player-provider';
import { ServiceWorkerRegister } from '@/components/service-worker-register';
import { AppShell } from '@/components/app-shell';
import { ThemeProvider } from '@/components/theme-provider';
import { ToastProvider } from '@/components/toast-provider';
import { TranslationGuard } from '@/components/translation-guard';

import { APP_NAME, APP_TAGLINE } from '@/lib/brand';
import { EARLY_SESSION_SCRIPT } from '@/lib/early-session';
import { EARLY_TAPS_SCRIPT } from '@/lib/early-taps';
import { PAGE_ERRORS_SCRIPT } from '@/lib/page-errors';
import { siteOrigin } from '@/lib/site';
import { THEME_SCRIPT } from '@/lib/theme-script';

import { PriceProvider } from '@/components/price-provider';
import { PullToRefresh } from '@/components/pull-to-refresh';
import { ProGiftReveal } from '@/components/pro-gift-reveal';
import { SeasonalCampaignPopup } from '@/components/seasonal-campaign-popup';
import { TagColorProvider } from '@/components/tag-color-provider';
import { VisitBeacon } from '@/components/visit-beacon';
import { AccountSettingsSync } from '@/components/account-settings-sync';
import './fonts.css';
import './globals.css';

// Fonts are self-hosted from public/fonts (see fonts.css) so builds never
// need to reach Google. Preloading the Latin files keeps text from
// flashing in the fallback font, as next/font did. JetBrains Mono (numbers) is left
// out: each file fetched here holds back the first drawing on a slow phone.
const PRELOADED_FONTS = [
  '/fonts/nunito-wordmark.90be3e33.woff2',
  '/fonts/dm-sans-latin.13971731.woff2',
  '/fonts/outfit-latin.7b0b24f3.woff2',
];

const DISPLAY_NAME = process.env.NEXT_PUBLIC_APP_NAME ?? APP_NAME;

export const metadata: Metadata = {
  // Canonical links and preview images resolve against the public origin.
  metadataBase: new URL(siteOrigin()),
  title: {
    default: DISPLAY_NAME,
    template: `%s · ${DISPLAY_NAME}`,
  },
  description: APP_TAGLINE,
  applicationName: DISPLAY_NAME,
  // Version the manifest URL so installed shortcuts re-read the current icon.
  manifest: '/manifest.webmanifest?v=3',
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
    // Solid background: iPhones paint a transparent icon black.
    apple: [{ url: '/icons/icon-apple-180.png', sizes: '180x180', type: 'image/png' }],
  },
  // No title or description here: each page is then shared under its own. The
  // picture is `opengraph-image.tsx`, unless a page has one of its own.
  openGraph: {
    type: 'website',
    siteName: DISPLAY_NAME,
    locale: 'en_US',
  },
  twitter: {
    card: 'summary_large_image',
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
  for (const href of PRELOADED_FONTS) {
    preload(href, { as: 'font', type: 'font/woff2', crossOrigin: 'anonymous' });
  }
  return (
    // The script below sets the theme on <html> before React runs.
    <html lang="en" suppressHydrationWarning>
      <head>
        <script
          dangerouslySetInnerHTML={{
            __html: `${PAGE_ERRORS_SCRIPT};${THEME_SCRIPT};${EARLY_SESSION_SCRIPT};${EARLY_TAPS_SCRIPT}`,
          }}
        />
      </head>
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
        <TranslationGuard />
        <AuthProvider>
          <PlayerProvider>
            <ToastProvider>
              <ThemeProvider>
                <VisitBeacon />
                <OfflineGuard />
                <ServiceWorkerRegister />
                <AccountSettingsSync />
                <TagColorProvider>
                  <PriceProvider>
                    <AppShell>{children}</AppShell>
                    <ProGiftReveal />
                    <SeasonalCampaignPopup />
                    <PullToRefresh />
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
