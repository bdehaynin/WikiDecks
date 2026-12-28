/**
 * components/load-error.tsx
 * ---------------------------------------------------------------------------
 * Shown where a list would be when it could not be loaded, so a lost
 * connection never reads as "you have nothing here".
 */

'use client';

import { useEffect, useRef, useState } from 'react';
import { CloudOff, Loader2, RotateCcw } from 'lucide-react';

import { EmptyState } from './empty-state';

export function LoadError({
  message,
  onRetry,
  bare,
}: {
  message: string;
  onRetry: () => void | Promise<void>;
  /** Inside a panel already: no second box. */
  bare?: boolean;
}) {
  const [retrying, setRetrying] = useState(false);

  async function retry() {
    setRetrying(true);
    try {
      await onRetry();
    } finally {
      setRetrying(false);
    }
  }

  // The connection is back: load without waiting for a tap.
  const latestRetry = useRef(retry);
  useEffect(() => {
    latestRetry.current = retry;
  });
  useEffect(() => {
    const onOnline = () => void latestRetry.current();
    window.addEventListener('online', onOnline);
    return () => window.removeEventListener('online', onOnline);
  }, []);

  return (
    <div role="alert">
      <EmptyState
        icon={<CloudOff className="h-9 w-9 text-ink-muted" aria-hidden />}
        title={message}
        bare={bare}
        action={
          <button
            type="button"
            onClick={() => void retry()}
            disabled={retrying}
            className="btn-primary mt-1"
          >
            {retrying ? (
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
            ) : (
              <RotateCcw className="h-4 w-4" aria-hidden />
            )}
            Try again
          </button>
        }
      />
    </div>
  );
}
