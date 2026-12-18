'use client';

import Link from 'next/link';
import { useSession } from 'next-auth/react';

/**
 * Calls to action on the public card page. Read from the client session so
 * the page itself stays the same for everyone and can be served from cache.
 */
export function CardPageActions({ pageUrl }: { pageUrl: string | null }) {
  const { status } = useSession();
  return (
    <div className="flex flex-wrap justify-center gap-3 sm:justify-start">
      {status === 'authenticated' ? (
        <Link className="btn-primary" href="/catalog">
          Open the catalog
        </Link>
      ) : (
        <>
          <Link className="btn-primary" href="/register">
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
