'use client';

import { useEffect } from 'react';

import { claimChunkReload } from '@/lib/stale-chunk';

/**
 * Last resort: the site's own shell crashed, so none of its styles or
 * providers can be relied on here.
 */
export default function GlobalError({ error }: { error: Error & { digest?: string } }) {
  useEffect(() => {
    if (claimChunkReload(error, window.sessionStorage)) window.location.reload();
    else {
      console.error(error);
      // React caught it, so the browser does not announce it (see `page-errors.ts`).
      window.__pageError?.(error);
    }
  }, [error]);

  return (
    <html lang="en">
      <body
        style={{
          margin: 0,
          minHeight: '100vh',
          display: 'grid',
          placeItems: 'center',
          background: '#2a3036',
          color: '#f1f5f9',
          fontFamily: 'system-ui, sans-serif',
          textAlign: 'center',
        }}
      >
        <main style={{ padding: 24 }}>
          <title>Something went wrong · WikiDecks</title>
          <h1 style={{ fontSize: 24 }}>Something went wrong</h1>
          <p style={{ margin: '8px 0' }}>Your cards and WikiCoins are safe.</p>
          <button
            type="button"
            onClick={() => window.location.reload()}
            style={{
              marginTop: 12,
              padding: '12px 20px',
              border: 0,
              borderRadius: 10,
              background: '#0276b6',
              color: '#fff',
              fontSize: 16,
              fontWeight: 600,
              cursor: 'pointer',
            }}
          >
            Reload the page
          </button>
        </main>
      </body>
    </html>
  );
}
