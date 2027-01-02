'use client';

/**
 * components/show-to-friend.tsx
 * ---------------------------------------------------------------------------
 * "Show a friend" in the card window and on a lot: each friend picked gets it as a message,
 * and the player's guild can get it in its chat. A lot can also leave the site as a link; a card
 * has its own Share button.
 */

import { useState } from 'react';
import dynamic from 'next/dynamic';
import { createPortal } from 'react-dom';
import { MessageCircle, Share2 } from 'lucide-react';

import { errorMessage, sendDirectMessage } from '@/lib/api-client';
import { lotMessage } from '@/lib/chat-card';
import { auctionLotPath } from '@/lib/sale-notice';
import { buildCardShareUrl, shareLink } from '@/lib/share';

import { useToast } from './toast-provider';

const PlayerPickerModal = dynamic(
  () => import('./player-picker-modal').then((module) => module.PlayerPickerModal),
  { loading: () => null },
);

const GuildChatRow = dynamic(
  () => import('./guild-chat-row').then((module) => module.GuildChatRow),
  { loading: () => null },
);

export function ShowToFriend({
  card,
  lotId,
  className,
}: {
  card: { id: string; displayTitle: string };
  /** The lot that sells this card: it is shown instead of the card. */
  lotId?: string;
  className?: string;
}) {
  const { notify } = useToast();
  const [picking, setPicking] = useState(false);
  const [guildTold, setGuildTold] = useState(false);
  const [told, setTold] = useState<Record<string, string>>({});

  /** Only for after a tap: the server knows no address of its own. */
  function message() {
    const { origin } = window.location;
    return lotId
      ? lotMessage(origin, { id: lotId, title: card.displayTitle })
      : buildCardShareUrl(origin, card.id);
  }

  async function show(friend: { id: string; username: string }) {
    setTold((known) => ({ ...known, [friend.id]: 'Sent' }));
    try {
      await sendDirectMessage(friend.id, message());
    } catch (cause) {
      setTold(({ [friend.id]: _, ...others }) => others);
      notify(errorMessage(cause, `Could not send this to ${friend.username}.`));
    }
  }

  async function shareLot(id: string) {
    const outcome = await shareLink({
      title: card.displayTitle,
      text: `${card.displayTitle} is up for auction on WikiDecks`,
      // The mark greets a visitor without an account with the sign-up form.
      url: `${window.location.origin}${auctionLotPath(id)}&shared=1`,
    });
    if (outcome === 'copied') notify('Link copied.', 'success');
    else if (outcome === 'failed') notify('Could not copy the link.', 'error');
  }

  return (
    <>
      <button type="button" onClick={() => setPicking(true)} className={className}>
        <MessageCircle className="h-4 w-4" aria-hidden />
        Show a friend
      </button>
      {picking
        ? createPortal(
            <PlayerPickerModal
              title="Show a friend"
              label={`Show ${card.displayTitle} to a friend`}
              settled={told}
              onClose={() => setPicking(false)}
              onPick={(friend) => void show(friend)}
              above={
                <>
                  <GuildChatRow
                    content={message()}
                    sentLabel="Sent"
                    sent={guildTold}
                    onSent={setGuildTold}
                  />
                  {lotId ? (
                    <button
                      type="button"
                      onClick={() => void shareLot(lotId)}
                      className="btn-ghost w-full shrink-0 !justify-start"
                    >
                      <Share2 className="h-4 w-4 shrink-0" aria-hidden />
                      Share link
                    </button>
                  ) : null}
                </>
              }
              // The card window can itself sit above other windows.
              className="z-[80]"
            />,
            document.body,
          )
        : null}
    </>
  );
}
