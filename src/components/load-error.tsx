/**
 * components/load-error.tsx
 * ---------------------------------------------------------------------------
 * Shown where a list would be when it could not be loaded, so a lost
 * connection never reads as "you have nothing here".
 */

'use client';

import { useState } from 'react';
import { CloudOff, Loader2, RotateCcw } from 'lucide-react';

import { EmptyState } from './empty-state';

export function LoadError({
  message,
  onRetry,
}: {
  message: string;
  onRetry: () => void | Promise<void>;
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

  return (
    <div role="alert">
      <EmptyState
        icon={<CloudOff className="h-9 w-9 text-ink-muted" aria-hidden />}
        title={message}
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
