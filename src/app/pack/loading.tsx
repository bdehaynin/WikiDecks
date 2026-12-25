import { Loader2 } from 'lucide-react';

/** The stage with its title, so the packs appear in place when they arrive. */
export default function Loading() {
  return (
    <div
      aria-busy="true"
      className="flex min-h-[calc(100dvh-8.5rem)] flex-col items-center rounded-2xl border border-[var(--border)] [background:var(--stage-bg)] px-4 pt-3 [box-shadow:var(--shadow-raised-lg)] sm:rounded-3xl sm:pt-4"
    >
      <h1 className="text-xl font-bold tracking-tight text-ink md:text-2xl">Open a Pack</h1>
      <div className="flex flex-1 items-center">
        <Loader2 className="h-6 w-6 animate-spin text-ink-muted" aria-hidden />
        <span className="sr-only">Loading</span>
      </div>
    </div>
  );
}
