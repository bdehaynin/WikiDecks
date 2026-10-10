import { Suspense } from 'react';
import { redirect } from 'next/navigation';
import { getServerSession } from 'next-auth';

import { authOptions } from '@/lib/auth';
import { getCatalogueCards } from '@/lib/server/cards';

import { AuthForm } from '@/components/auth-form';
import { LandingFeatures, LandingHero, LandingHeroCarousel } from '@/components/landing-showcase';

/**
 * Signed-out marketing page: card carousel, hero and feature rows on the
 * left, a sticky signup form on the right. Signed-in visitors never see it
 * - they go straight to the pack stage.
 */
export const dynamic = 'force-dynamic';

export default async function HomePage() {
  const session = await getServerSession(authOptions);
  if (session?.user) redirect('/pack');

  const catalogue = await getCatalogueCards(24);

  return (
    <div className="mx-auto w-full max-w-6xl px-4 pb-16 pt-6 sm:px-6 lg:grid lg:grid-cols-[minmax(0,1fr)_400px] lg:gap-12 lg:px-8">
      <div className="min-w-0 lg:col-start-1 lg:row-start-1">
        <LandingHeroCarousel cards={catalogue.cards} />
        <div className="mt-8">
          <LandingHero />
        </div>
      </div>

      <aside
        aria-label="Create your account"
        className="mt-10 lg:col-start-2 lg:row-span-2 lg:row-start-1 lg:mt-0"
      >
        <div className="lg:sticky lg:top-6">
          <Suspense fallback={<div className="panel mx-auto max-w-md animate-pulse p-6" />}>
            <AuthForm mode="register" />
          </Suspense>
        </div>
      </aside>

      <div className="min-w-0 lg:col-start-1 lg:row-start-2">
        <LandingFeatures cards={catalogue.cards} />
        <p className="border-t border-white/5 pt-6 text-xs text-slate-600">
          Card data derived from{' '}
          <a
            href="https://en.wikipedia.org"
            target="_blank"
            rel="noopener noreferrer"
            className="text-slate-400 underline underline-offset-2 hover:text-blue-400"
          >
            English Wikipedia
          </a>{' '}
          via the Wikimedia APIs. Article content and images are licensed by their respective
          authors under CC BY-SA 4.0.
        </p>
      </div>
    </div>
  );
}
