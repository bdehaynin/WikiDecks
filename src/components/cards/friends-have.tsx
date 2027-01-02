'use client';

/**
 * components/cards/friends-have.tsx
 * ---------------------------------------------------------------------------
 * In the window of a card the player misses: the friends who could trade it. In the window of a
 * card they have: the friends who wish for it. A tap on one opens an offer with that copy
 * already picked.
 */

import { useState } from 'react';
import dynamic from 'next/dynamic';
import { createPortal } from 'react-dom';
import { ArrowLeftRight } from 'lucide-react';

import type { FriendWithCard, PublicInventoryCard } from '@/lib/api-client';
import type { DisplayCard } from '@/lib/card-types';
import { sentOfferNotice } from '@/lib/trades';

import { usePlayer } from '../player-provider';
import { useToast } from '../toast-provider';
import { UserAvatar } from '../user-avatar';

const TradeProposalModal = dynamic(
  () => import('../trade-proposal-modal').then((module) => module.TradeProposalModal),
  { loading: () => null },
);

/** The copy of the card in the window that changes hands, as the offer picks it. */
function copyOf(card: DisplayCard, friend: FriendWithCard): PublicInventoryCard {
  return {
    userCardId: friend.userCardId,
    side: 'SENDER',
    acquiredAt: null,
    tags: [],
    tradable: true,
    card: {
      ...card,
      isSensitive: card.isSensitive ?? false,
      variant: { isFullArt: false, isShiny: friend.isShiny },
    },
  };
}

export function FriendsHave({
  card,
  friends,
  wanting = false,
  onTraded,
}: {
  card: DisplayCard;
  friends: readonly FriendWithCard[];
  /** They wish for the player's card, instead of having one to give. */
  wanting?: boolean;
  /** The friend took the offer at once, so the card changed hands. */
  onTraded: () => void;
}) {
  const [asked, setAsked] = useState<FriendWithCard | null>(null);
  const { notify } = useToast();
  const { refresh: refreshPlayer } = usePlayer();

  return (
    <section
      aria-label={wanting ? 'Friends who want this card' : 'Friends who have this card'}
      className="space-y-2"
    >
      <h3 className="text-xs font-semibold uppercase tracking-wide text-ink-muted">
        {wanting ? 'Friends who want it' : 'Friends who have it'}
      </h3>
      <ul className="flex flex-wrap gap-2">
        {friends.map((friend) => (
          <li key={friend.userId} className="max-w-full">
            <button
              type="button"
              onClick={() => setAsked(friend)}
              aria-label={
                wanting
                  ? `Offer this card to ${friend.username}`
                  : `Offer ${friend.username} a trade for this card`
              }
              title="Offer a trade"
              className="inline-flex min-h-10 max-w-full items-center gap-2 rounded-full border border-surface-border bg-surface-sunken py-1 pl-1 pr-3 text-sm font-medium text-ink-body transition-colors hover:border-blue-400/60 hover:text-ink"
            >
              <UserAvatar
                username={friend.username}
                src={friend.avatar}
                avatarCard={friend.avatarCard}
                size={30}
              />
              <span translate="no" className="truncate">
                {friend.username}
              </span>
              <ArrowLeftRight className="h-4 w-4 shrink-0 text-ink-muted" aria-hidden />
            </button>
          </li>
        ))}
      </ul>
      {asked
        ? createPortal(
            <TradeProposalModal
              receiverId={asked.userId}
              receiverUsername={asked.username}
              {...(wanting
                ? { offered: copyOf(card, asked), firstSide: 'theirs' as const }
                : { wanted: copyOf(card, asked) })}
              above
              onClose={() => setAsked(null)}
              onCreated={(outcome) => {
                setAsked(null);
                const notice = sentOfferNotice(outcome, asked.username);
                notify(notice.message, notice.kind);
                if (outcome === 'ACCEPTED') {
                  void refreshPlayer();
                  onTraded();
                }
              }}
            />,
            document.body,
          )
        : null}
    </section>
  );
}
