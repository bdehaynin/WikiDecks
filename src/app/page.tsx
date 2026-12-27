import { Suspense } from 'react';
import type { Metadata } from 'next';
import Link from 'next/link';
import { SELLER } from '@/lib/legal';
import { redirect } from 'next/navigation';
import { getServerSession } from 'next-auth';
import { preload } from 'react-dom';

import { authOptions } from '@/lib/auth';
import { APP_NAME, APP_SHORT_TAGLINE } from '@/lib/brand';
import { cardBackgroundUrl } from '@/lib/card-backgrounds';
import { jsonLdScript, siteStructuredData } from '@/lib/card-seo';
import { siteOrigin } from '@/lib/site';
import { getLandingCards } from '@/lib/server/cards';

import { LandingAuthPanel } from '@/components/landing-auth-panel';
import { Logo } from '@/components/logo';
import {
  LandingBrand,
  LandingFeatures,
  LandingHero,
  LandingHeroCarousel,
} from '@/components/landing-showcase';

/**
 * Signed-out marketing page: card carousel, hero and feature rows on the
 * left, a sticky signup form on the right. Signed-in visitors never see it
 * - they go straight to the pack stage.
 */
export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: { absolute: `${APP_NAME}: collect Wikipedia as trading cards` },
  description: APP_SHORT_TAGLINE,
  // One address for search engines, whatever sign-in parameters a link carries.
  alternates: { canonical: '/' },
};

export default async function HomePage({
  searchParams,
}: {
  searchParams: Promise<{ callbackUrl?: string | string[] }>;
}) {
  const session = await getServerSession(authOptions);
  if (session?.user) redirect('/pack');

  const { callbackUrl } = await searchParams;
  const { carousel, features } = await getLandingCards();
  // The first cards on a phone's screen: their backgrounds go ahead of the page's code.
  for (const card of carousel.slice(0, 2)) {
    preload(cardBackgroundUrl(card.rarity), { as: 'image', fetchPriority: 'high' });
  }

  return (
    <main className="min-h-screen overflow-x-clip lg:grid lg:grid-cols-[minmax(0,1.1fr)_minmax(420px,0.9fr)]">
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{
          __html: jsonLdScript(siteStructuredData(siteOrigin(), APP_NAME)),
        }}
      />
      <section className="min-w-0 px-5 pb-12 pt-7 sm:px-8 sm:pt-9 lg:px-[clamp(2.5rem,6vw,6rem)] lg:pb-16 lg:pt-10">
        <div className="mx-auto max-w-5xl">
          <LandingBrand />
        </div>
        <div className="-mx-5 mt-7 sm:-mx-8 sm:mt-9 lg:-mx-[clamp(2.5rem,6vw,6rem)]">
          <LandingHeroCarousel cards={carousel} />
        </div>
        <div className="mx-auto max-w-5xl">
          <div className="mt-8 sm:mt-10">
            <LandingHero callbackUrl={typeof callbackUrl === 'string' ? callbackUrl : undefined} />
          </div>
          <div className="mt-10 sm:mt-14">
            <LandingFeatures cards={features} />
          </div>
          <p className="mt-4 border-t border-[var(--border)] pt-6 text-xs text-ink-muted">
            Card data derived from{' '}
            <a
              href="https://en.wikipedia.org"
              target="_blank"
              rel="noopener noreferrer"
              className="text-ink-secondary underline underline-offset-2 hover:text-ink-accent"
            >
              English Wikipedia
            </a>{' '}
            via the Wikimedia APIs. Wikipedia article text is available under CC BY-SA 4.0; images
            may have separate author credits and license terms on their source pages.
          </p>
          <nav aria-label="Legal" className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-xs">
            <Link href="/legal/terms" className="text-ink-secondary hover:text-ink-accent">
              Terms
            </Link>
            <Link href="/legal/privacy" className="text-ink-secondary hover:text-ink-accent">
              Privacy
            </Link>
            <Link href="/legal/notice" className="text-ink-secondary hover:text-ink-accent">
              Legal notice
            </Link>
            <a
              href={`mailto:${SELLER.contactEmail}`}
              className="text-ink-secondary hover:text-ink-accent"
            >
              Contact
            </a>
          </nav>
        </div>
      </section>

      <aside
        id="account"
        aria-label="Account"
        className="flex min-h-dvh min-w-0 items-center justify-center border-t border-[var(--border)] bg-[var(--panel)] px-5 py-10 sm:px-8 lg:sticky lg:top-0 lg:h-screen lg:self-start lg:overflow-y-auto lg:border-l lg:border-t-0 lg:px-10 lg:py-16"
      >
        <div className="w-full max-w-md">
          {/* On a phone a link can land straight on the form, with nothing else in view. */}
          <div className="mb-6 flex justify-center lg:hidden">
            <Logo size={36} />
          </div>
          {/* As tall as the form: on a phone the page must already be long enough
              for a link to #account to scroll the form into view. */}
          <Suspense
            fallback={<div className="panel mx-auto min-h-[36rem] max-w-md animate-pulse p-6" />}
          >
            <LandingAuthPanel />
          </Suspense>
        </div>
      </aside>
    </main>
  );
}
