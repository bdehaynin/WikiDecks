import Link from 'next/link';
import { Package } from 'lucide-react';

/**
 * What a link that leads nowhere opens: the plain 404 and the shared pages
 * use it. The "404" is drawn as a card that is missing from the collection,
 * face down and tilted, so even a dead link looks like part of the game.
 */
export function NotFoundScreen({
  title,
  description,
  action,
}: {
  title: string;
  description?: string;
  action: { href: string; label: string };
}) {
  const opensPack = action.href === '/pack';
  return (
    <div className="mx-auto flex min-h-[60vh] max-w-md flex-col items-center justify-center gap-6 px-5 text-center">
      <MissingCard />
      <div className="space-y-2">
        <h1 className="text-2xl font-bold tracking-tight text-ink">{title}</h1>
        {description ? <p className="text-ink-secondary">{description}</p> : null}
      </div>
      <div className="flex flex-wrap justify-center gap-3">
        <Link href={action.href} className="btn-primary">
          {opensPack ? <Package className="h-4 w-4" aria-hidden /> : null}
          {action.label}
        </Link>
        <Link href="/" className="btn-ghost">
          Home
        </Link>
      </div>
    </div>
  );
}

/** A card-shaped empty slot: "No. 404, missing from every collection". */
function MissingCard() {
  return (
    <div aria-hidden className="relative h-44 w-32 select-none">
      {/* The card behind it, for depth. */}
      <div className="absolute inset-0 rotate-[8deg] rounded-xl bg-surface-sunken ring-1 ring-surface-border" />
      <div className="absolute inset-0 -rotate-[4deg] overflow-hidden rounded-xl bg-gradient-to-b from-[var(--panel-solid)] to-surface-sunken p-2 shadow-lg ring-1 ring-surface-border">
        <div className="flex h-full flex-col rounded-lg border-2 border-dashed border-surface-border">
          <div className="flex items-center justify-between px-2 pt-1.5 text-[10px] font-bold uppercase tracking-wider text-ink-muted">
            <span>No. 404</span>
            <span>???</span>
          </div>
          <div className="mx-2 mt-1.5 grid flex-1 place-items-center rounded-md bg-surface-sunken ring-1 ring-inset ring-surface-border">
            <span className="text-4xl font-black text-ink-muted/60">?</span>
          </div>
          <p className="px-2 py-1.5 text-[10px] font-semibold text-ink-muted">Missing card</p>
        </div>
      </div>
    </div>
  );
}
