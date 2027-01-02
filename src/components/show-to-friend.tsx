'use client';

/**
 * components/show-to-friend.tsx
 * ---------------------------------------------------------------------------
 * "Show a friend" in the card window and on a lot: each friend picked gets it as a message.
 */

import { useState } from 'react';
import dynamic from 'next/dynamic';
import { createPortal } from 'react-dom';
import { MessageCircle } from 'lucide-react';

import { errorMessage, sendDirectMessage } from '@/lib/api-client';
import { lotMessage } from '@/lib/chat-card';
import { buildCardShareUrl } from '@/lib/share';

import { useToast } from './toast-provider';

const PlayerPickerModal = dynamic(
  () => import('./player-picker-modal').then((module) => module.PlayerPickerModal),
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
  const [told, setTold] = useState<Record<string, string>>({});

  async function show(friend: { id: string; username: string }) {
    setTold((known) => ({ ...known, [friend.id]: 'Sent' }));
    try {
      const { origin } = window.location;
      await sendDirectMessage(
        friend.id,
        lotId
          ? lotMessage(origin, { id: lotId, title: card.displayTitle })
          : buildCardShareUrl(origin, card.id),
      );
    } catch (cause) {
      setTold(({ [friend.id]: _, ...others }) => others);
      notify(errorMessage(cause, `Could not send this to ${friend.username}.`));
    }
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
              // The card window can itself sit above other windows.
              className="z-[80]"
            />,
            document.body,
          )
        : null}
    </>
  );
}
