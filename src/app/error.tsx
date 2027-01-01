'use client';

import { useEffect } from 'react';

import { claimChunkReload } from '@/lib/stale-chunk';

/** Shown inside the site's shell when a page crashes, instead of a blank screen. */
export default function PageError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    if (claimChunkReload(error, window.sessionStorage)) window.location.reload();
    else {
      console.error(error);
      // React caught it, so the browser does not announce it (see `page-errors.ts`).
      window.__pageError?.(error);
    }
  }, [error]);

  return (
    <div className="mx-auto flex min-h-[60vh] max-w-md flex-col items-center justify-center gap-5 px-5 text-center">
      <h1 className="text-2xl font-bold tracking-tight text-ink">Something went wrong</h1>
      <p className="text-sm text-ink-secondary">Your cards and WikiCoins are safe.</p>
      <div className="flex flex-wrap justify-center gap-3">
        <button type="button" onClick={reset} className="btn-primary">
          Try again
        </button>
        {/* A full page load on purpose: it also clears whatever broke. */}
        <button type="button" onClick={() => window.location.assign('/')} className="btn-ghost">
          Home
        </button>
      </div>
      {error.digest ? (
        <p className="font-mono text-xs text-ink-muted">Error {error.digest}</p>
      ) : null}
    </div>
  );
}
