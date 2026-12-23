'use client';

import Link from 'next/link';
import { useSession } from 'next-auth/react';
import { useEffect, useState } from 'react';

import { getOwnedCardCount } from '@/lib/api-client';

/**
 * Calls to action on the public card page. Read from the client session so
 * the page itself stays the same for everyone and can be served from cache.
 */
export function CardPageActions({ cardId, pageUrl }: { cardId: string; pageUrl: string | null }) {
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
  return (
    <div className="flex flex-wrap justify-center gap-3 sm:justify-start">
      {owned !== null ? (
        <p className="w-full text-sm font-medium text-ink">
          {owned === 0
            ? 'Not in your collection yet'
            : `In your collection: ${owned} ${owned === 1 ? 'copy' : 'copies'}`}
        </p>
      ) : null}
      {signedIn ? (
        <Link className="btn-primary" href="/catalog">
          Open the catalog
        </Link>
      ) : (
        <>
          <Link
            className="btn-primary"
            href={`/register?callbackUrl=${encodeURIComponent(`/card/${cardId}`)}`}
          >
            Start collecting
          </Link>
          <Link className="btn-ghost" href="/catalog">
            Browse the catalog
          </Link>
        </>
      )}
      {pageUrl ? (
        <a
          className="btn-ghost text-ink-accent"
          href={pageUrl}
          target="_blank"
          rel="noopener noreferrer"
        >
          Read on Wikipedia →
        </a>
      ) : null}
    </div>
  );
}
