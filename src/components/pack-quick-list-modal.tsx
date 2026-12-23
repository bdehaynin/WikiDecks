'use client';

import type { DisplayCard } from '@/lib/card-types';
import { AuctionListingModal } from './auction-listing-modal';

/** Listing stays over the current reveal; closing returns to the same card. */
export function PackQuickListModal({
  card,
  onClose,
  onListed,
}: {
  card: DisplayCard;
  onClose: () => void;
  onListed: () => void;
}) {
  return <AuctionListingModal initialCard={card} onClose={onClose} onCreated={onListed} />;
}
