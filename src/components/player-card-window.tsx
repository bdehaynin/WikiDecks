'use client';

/**
 * components/player-card-window.tsx
 * ---------------------------------------------------------------------------
 * A card of another player's collection: its details, and for a friend's card
 * the offer of a trade for it. Both open over the whole page: the blur of a
 * `.panel` around them would hold a fixed window inside that panel.
 */

import { useState } from 'react';
import { createPortal } from 'react-dom';

import { toDisplayCardFromInventory, type PublicInventoryCard } from '@/lib/api-client';
import type { CardNeighbours } from '@/lib/card-neighbours';
import { sentOfferNotice } from '@/lib/trades';

import { CardDetailsModal } from './cards/card-details-modal';
import { usePlayer } from './player-provider';
import { useToast } from './toast-provider';
import { TradeProposalModal } from './trade-proposal-modal';

export function PlayerCardWindow({
  card,
  userId,
  tradeWith,
  onClose,
  onTraded,
  neighbours,
}: {
  card: PublicInventoryCard;
  userId: string;
  /** The player's name when they are a friend: only friends trade. */
  tradeWith: string | null;
  onClose: () => void;
  /** The friend took the offer at once, so the card changed hands. */
  onTraded?: () => void;
  neighbours?: CardNeighbours;
}) {
  const [trading, setTrading] = useState(false);
  const { notify } = useToast();
  const { refresh: refreshPlayer } = usePlayer();

  if (trading && tradeWith !== null) {
    return createPortal(
      <TradeProposalModal
        receiverId={userId}
        receiverUsername={tradeWith}
        wanted={card}
        onClose={onClose}
        onCreated={(outcome) => {
          onClose();
          const notice = sentOfferNotice(outcome, tradeWith);
          notify(notice.message, notice.kind);
          if (outcome === 'ACCEPTED') {
            void refreshPlayer();
            onTraded?.();
          }
        }}
      />,
      document.body,
    );
  }
  return (
    <CardDetailsModal
      card={toDisplayCardFromInventory(card)}
      owner={null}
      isPro={false}
      onClose={onClose}
      onChanged={() => {}}
      portal
      neighbours={neighbours}
      onTrade={tradeWith !== null && card.tradable !== false ? () => setTrading(true) : undefined}
    />
  );
}
