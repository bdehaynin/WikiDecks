'use client';

/**
 * components/profile-actions.tsx
 * ---------------------------------------------------------------------------
 * What a player can do from someone else's profile: add them as a friend,
 * then message them or challenge them to a battle (both need a friendship),
 * and propose a trade (open to anyone).
 */

import { useState } from 'react';
import Link from 'next/link';
import { Check, Loader2, MessageCircle, Send, Swords, UserPlus } from 'lucide-react';

import { errorMessage, sendFriendRequest, type ProfileRelationship } from '@/lib/api-client';
import { TradeProposalModal } from './trade-proposal-modal';
import { useToast } from './toast-provider';

export function ProfileActions({
  userId,
  username,
  relationship,
  onRelationshipChange,
}: {
  userId: string;
  username: string;
  relationship: ProfileRelationship;
  onRelationshipChange: (next: ProfileRelationship) => void;
}) {
  const { notify } = useToast();
  const [busy, setBusy] = useState(false);
  const [trading, setTrading] = useState(false);

  async function befriend() {
    setBusy(true);
    try {
      const result = await sendFriendRequest(userId);
      if (result.status === 'ACCEPTED') {
        onRelationshipChange('friends');
        notify(`You and ${username} are now friends.`, 'success');
      } else {
        onRelationshipChange('pending_outgoing');
        notify(`Friend request sent to ${username}.`, 'success');
      }
    } catch (cause) {
      notify(errorMessage(cause, 'Could not send the friend request.'), 'error');
    } finally {
      setBusy(false);
    }
  }

  const friends = relationship === 'friends';

  return (
    <div className="flex flex-wrap gap-2" aria-label={`Actions for ${username}`}>
      {friends ? (
        <>
          <Link
            href={`/battle?friend=${encodeURIComponent(username)}`}
            className="btn-primary !px-3 !py-1.5 text-sm"
          >
            <Swords className="h-4 w-4" aria-hidden />
            Challenge
          </Link>
          <Link
            href={`/messages?with=${encodeURIComponent(userId)}`}
            className="btn-ghost !px-3 !py-1.5 text-sm"
          >
            <MessageCircle className="h-4 w-4" aria-hidden />
            Message
          </Link>
        </>
      ) : relationship === 'pending_outgoing' ? (
        <button type="button" disabled className="btn-ghost !px-3 !py-1.5 text-sm">
          <Check className="h-4 w-4" aria-hidden />
          Request sent
        </button>
      ) : (
        <button
          type="button"
          onClick={() => void befriend()}
          disabled={busy}
          className="btn-primary !px-3 !py-1.5 text-sm"
        >
          {busy ? (
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
          ) : (
            <UserPlus className="h-4 w-4" aria-hidden />
          )}
          {relationship === 'pending_incoming' ? 'Accept friend request' : 'Add friend'}
        </button>
      )}
      <button
        type="button"
        onClick={() => setTrading(true)}
        className="btn-ghost !px-3 !py-1.5 text-sm"
      >
        <Send className="h-4 w-4" aria-hidden />
        Propose a trade
      </button>

      {trading ? (
        <TradeProposalModal
          receiverId={userId}
          receiverUsername={username}
          onClose={() => setTrading(false)}
          onCreated={() => {
            setTrading(false);
            notify(`Trade offer sent to ${username}.`, 'success');
          }}
        />
      ) : null}
    </div>
  );
}
