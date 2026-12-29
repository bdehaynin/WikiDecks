/**
 * app/first-pack/page.tsx
 * ---------------------------------------------------------------------------
 * The pack a visitor opens before creating an account. Signed-in players
 * never see it: the middleware sends them to their own packs.
 */

import { Suspense } from 'react';
import type { Metadata } from 'next';
import { cookies } from 'next/headers';

import { GUEST_PACK_COOKIE } from '@/lib/guest-pack';
import { NOT_AFFILIATED } from '@/lib/legal';
import { readGuestPack } from '@/lib/server/guest-packs';

import { FirstPack } from '@/components/first-pack';
import { LandingBrand, LandingLegalLinks } from '@/components/landing-showcase';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: 'Open your first pack',
  description: 'Open a pack of five Wikipedia cards. No account needed.',
  // What it shows depends on the visitor; search engines get the home page.
  robots: { index: false, follow: true },
};

export default async function FirstPackPage() {
  const token = (await cookies()).get(GUEST_PACK_COOKIE)?.value;
  const state = await readGuestPack(token);
  return (
    <main className="flex min-h-dvh flex-col gap-8 overflow-x-clip px-5 pb-6 pt-7 sm:px-8 sm:pt-9">
      <div className="mx-auto w-full max-w-6xl">
        <LandingBrand />
      </div>
      <div className="flex w-full flex-1 flex-col justify-center">
        <Suspense
          fallback={<div className="panel mx-auto min-h-[24rem] w-full max-w-md animate-pulse" />}
        >
          <FirstPack initial={state} />
        </Suspense>
      </div>
      <footer>
        <p className="mb-2 text-center text-xs text-ink-secondary">{NOT_AFFILIATED}</p>
        <LandingLegalLinks className="justify-center" />
      </footer>
    </main>
  );
}
