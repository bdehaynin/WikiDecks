import { Loader2 } from 'lucide-react';

/** Messages before the player is known. */
export function MessagesOutline() {
  return (
    <div className="panel flex h-48 items-center justify-center" aria-busy="true">
      <Loader2 className="h-5 w-5 animate-spin text-ink-muted" aria-hidden />
      <span className="sr-only">Checking your session</span>
    </div>
  );
}
