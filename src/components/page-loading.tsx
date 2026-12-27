/**
 * components/page-loading.tsx
 * ---------------------------------------------------------------------------
 * Shown the moment a menu link is tapped, until the server has answered.
 * Pages whose address carries options (`?q=`, `?with=`) are built per visit, so
 * on a slow connection a tap looked ignored for seconds without it.
 */

import { Loader2 } from 'lucide-react';

/** The empty panel with a spinner, below a title the page already shows. */
export function PanelLoading() {
  return (
    <div className="panel flex h-48 items-center justify-center" aria-busy="true">
      <Loader2 className="h-5 w-5 animate-spin text-ink-muted" aria-hidden />
      <span className="sr-only">Loading</span>
    </div>
  );
}

export function PageLoading({ title }: { title?: string }) {
  return (
    <div className="space-y-6">
      {title ? (
        <header>
          <h1 className="text-2xl font-bold tracking-tight text-ink">{title}</h1>
        </header>
      ) : null}
      <PanelLoading />
    </div>
  );
}
