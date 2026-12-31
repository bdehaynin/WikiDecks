import type { CardGridSize } from './card-grid-size';
import { CardGridLoading } from './card-grid-size';

/**
 * The Auction House before the player is known: the page's own outline, not a spinner, because
 * on a slow phone this is on screen for seconds.
 */
export function MarketplaceOutline({ size = 'medium' }: { size?: CardGridSize }) {
  return (
    <div className="space-y-6">
      <div
        aria-hidden
        className="h-11 rounded-xl bg-surface-sunken ring-1 ring-surface-border max-sm:h-[3.625rem]"
      />
      <div aria-hidden className="panel h-[2.875rem]" />
      <div aria-hidden className="panel h-44 sm:h-[7.125rem] lg:h-[7.875rem]" />
      <CardGridLoading size={size} label="Loading auctions" />
    </div>
  );
}
