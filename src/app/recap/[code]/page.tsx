import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { cache } from 'react';

import { SharedRecap } from '@/components/shared-recap';
import { getCurrentUserId } from '@/lib/auth/session';
import { sharedRecapDescription, sharedRecapHeading } from '@/lib/season-recap';
import { loadSharedSeasonRecap } from '@/lib/server/season-recap';

export const dynamic = 'force-dynamic';

const loadRecap = cache((code: string) => loadSharedSeasonRecap(code));

type Props = { params: Promise<{ code: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { code } = await params;
  const recap = await loadRecap(code);
  if (!recap) return { title: 'Recap not found' };
  const title = sharedRecapHeading(recap);
  const description = sharedRecapDescription(recap);
  return {
    title,
    description,
    // A player's page: shared by link, not listed by search engines.
    robots: { index: false, follow: false },
    openGraph: { title, description, type: 'website', url: `/recap/${code}` },
    twitter: { card: 'summary_large_image', title, description },
  };
}

/**
 * Public page for one player's season recap. Only the player's own Share
 * button makes a working link (the code is signed), and anyone with the link
 * can open it, signed in or not (the middleware lets it through).
 */
export default async function SharedRecapPage({ params }: Props) {
  const { code } = await params;
  const recap = await loadRecap(code);
  if (!recap) notFound();
  const signedIn = (await getCurrentUserId()) !== null;
  return (
    <div className="py-2 sm:py-6">
      <SharedRecap recap={recap} signedIn={signedIn} />
    </div>
  );
}
