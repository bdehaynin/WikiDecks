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
import { readGuestPack } from '@/lib/server/guest-packs';

import { FirstPack } from '@/components/first-pack';

import { FirstPackFrame, FirstPackWait } from './frame';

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
    <FirstPackFrame>
      <Suspense fallback={<FirstPackWait />}>
        <FirstPack initial={state} />
      </Suspense>
    </FirstPackFrame>
  );
}
