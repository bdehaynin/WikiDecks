'use client';

import Link from 'next/link';
import { useSession } from 'next-auth/react';
import { useEffect, useState } from 'react';
import { PackageOpen } from 'lucide-react';

import { getOwnedCardCount } from '@/lib/api-client';
import { BOOSTER_CAP } from '@/lib/boosters';

/** Leads to the sign-up form, and from there straight to the first pack. */
export function StartPlayingLink() {
  return (
    <Link
      className="btn-primary w-full max-w-xs px-6 py-3 text-base sm:w-auto"
      href="/register"
      prefetch={false}
    >
      <PackageOpen className="h-5 w-5" aria-hidden />
      Open {BOOSTER_CAP} free packs
    </Link>
  );
}

/**
 * Calls to action on the public card page. Read from the client session so
 * the page itself stays the same for everyone and can be served from cache.
 */
export function CardPageActions({ cardId }: { cardId: string }) {
  const { status } = useSession();
  const signedIn = status === 'authenticated';
  const [owned, setOwned] = useState<number | null>(null);
  useEffect(() => {
    if (!signedIn) return;
    let current = true;
    getOwnedCardCount(cardId)
      .then(({ count }) => current && setOwned(count))
      .catch(() => undefined);
    return () => {
      current = false;
    };
  }, [cardId, signedIn]);

  if (!signedIn) return <StartPlayingLink />;
  return (
    <div className="space-y-4">
      {owned !== null ? (
        <p className="text-sm font-medium text-ink">
          {owned === 0
            ? 'Not in your collection yet'
            : `In your collection: ${owned} ${owned === 1 ? 'copy' : 'copies'}`}
        </p>
      ) : null}
      <div className="flex flex-wrap justify-center gap-3 md:justify-start">
        <Link className="btn-primary" href="/pack">
          Open packs
        </Link>
        <Link className="btn-ghost" href="/catalog">
          Open the catalog
        </Link>
      </div>
    </div>
  );
}
