'use client';

/**
 * components/trade-with.tsx
 * ---------------------------------------------------------------------------
 * The trade window opened from a list of players. It takes care of the notice
 * once the offer is sent, and of the balance when the offer is taken at once.
 */

import dynamic from 'next/dynamic';
import { createPortal } from 'react-dom';

import { sentOfferNotice } from '@/lib/trades';

import { usePlayer } from './player-provider';
import { useToast } from './toast-provider';

const TradeProposalModal = dynamic(
  () => import('./trade-proposal-modal').then((module) => module.TradeProposalModal),
  { loading: () => null },
);

export function TradeWith({
  player,
  onClose,
}: {
  player: { userId: string; username: string };
  onClose: () => void;
}) {
  const { notify } = useToast();
  const { refresh } = usePlayer();
  // The panel's blur would hold a fixed window inside it.
  return createPortal(
    <TradeProposalModal
      receiverId={player.userId}
      receiverUsername={player.username}
      onClose={onClose}
      onCreated={(outcome) => {
        onClose();
        const notice = sentOfferNotice(outcome, player.username);
        notify(notice.message, notice.kind);
        if (outcome === 'ACCEPTED') void refresh();
      }}
    />,
    document.body,
  );
}
