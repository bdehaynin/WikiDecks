import { Suspense } from 'react';
import { redirect } from 'next/navigation';
import { getServerSession } from 'next-auth';

import { authOptions } from '@/lib/auth';
import { getLandingCards } from '@/lib/server/cards';

import { AuthForm } from '@/components/auth-form';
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

export default async function HomePage() {
  const session = await getServerSession(authOptions);
  if (session?.user) redirect('/pack');

  const { carousel, features } = await getLandingCards();

  return (
    <div className="min-h-screen overflow-x-clip bg-[#090c0a] lg:grid lg:grid-cols-[minmax(0,1.1fr)_minmax(420px,0.9fr)]">
      <section className="min-w-0 bg-[#111815] px-5 pb-12 pt-7 sm:px-8 sm:pt-9 lg:px-[clamp(2.5rem,6vw,6rem)] lg:pb-16 lg:pt-10">
        <div className="mx-auto max-w-5xl">
          <LandingBrand />
        </div>
        <div className="-mx-5 mt-7 sm:-mx-8 sm:mt-9 lg:-mx-[clamp(2.5rem,6vw,6rem)]">
          <LandingHeroCarousel cards={carousel} />
        </div>
        <div className="mx-auto max-w-5xl">
          <div className="mt-8 sm:mt-10">
            <LandingHero />
          </div>
          <div className="mt-10 sm:mt-14">
            <LandingFeatures cards={features} />
          </div>
          <p className="mt-4 border-t border-white/10 pt-6 text-xs text-slate-500">
            Card data derived from{' '}
            <a
              href="https://en.wikipedia.org"
              target="_blank"
              rel="noopener noreferrer"
              className="text-slate-300 underline underline-offset-2 hover:text-blue-300"
            >
              English Wikipedia
            </a>{' '}
            via the Wikimedia APIs. Wikipedia article text is available under CC BY-SA 4.0; images
            may have separate author credits and license terms on their source pages.
          </p>
        </div>
      </section>

      <aside
        aria-label="Create your account"
        className="flex min-w-0 items-center justify-center border-t border-white/15 bg-[#090c0a] px-5 py-10 sm:px-8 lg:sticky lg:top-0 lg:h-screen lg:self-start lg:overflow-y-auto lg:border-l lg:border-t-0 lg:px-10 lg:py-16"
      >
        <div className="w-full max-w-md">
          <Suspense fallback={<div className="panel mx-auto max-w-md animate-pulse p-6" />}>
            <AuthForm mode="register" />
          </Suspense>
        </div>
      </aside>
    </div>
  );
}
