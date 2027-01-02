'use client';

/**
 * components/profile-actions.tsx
 * ---------------------------------------------------------------------------
 * What a player can do from someone else's profile: challenge them to a
 * battle and message them (friends always; anyone else unless that player
 * limited it to friends in Settings), add them as a friend, and propose a
 * trade (friends only), or block them.
 */

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Check, Loader2, MessageCircle, Send, Swords, UserPlus } from 'lucide-react';

import {
  ApiError,
  answerLost,
  errorMessage,
  sendFriendRequest,
  type ProfileContact,
  type ProfileRelationship,
} from '@/lib/api-client';
import { battleRequest } from '@/lib/wiki-battle-client';
import { sentOfferNotice } from '@/lib/trades';
import { BlockPlayerButton } from './block-player-button';
import { ConfirmDialog } from './confirm-dialog';
import { ReportButton } from './report-dialog';
import { TradeProposalModal } from './trade-proposal-modal';
import { usePlayer } from './player-provider';
import { useToast } from './toast-provider';

export function ProfileActions({
  userId,
  username,
  isBot = false,
  invite = null,
  relationship,
  contact,
  onRelationshipChange,
  onBlockedChange,
}: {
  userId: string;
  username: string;
  /** Run by the game: challenges to it are free. */
  isBot?: boolean;
  /** The code of their own invite link, when the player came from it. */
  invite?: string | null;
  relationship: ProfileRelationship;
  contact: ProfileContact | null;
  onRelationshipChange: (next: ProfileRelationship) => void;
  onBlockedChange: () => void;
}) {
  const { notify } = useToast();
  const { refresh: refreshPlayer } = usePlayer();
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [challenging, setChallenging] = useState(false);
  const [asking, setAsking] = useState(false);
  const [inviteUsed, setInviteUsed] = useState(false);
  const [trading, setTrading] = useState(false);

  // Leaving while the battle is being made must not pull the player back.
  const hereRef = useRef(false);
  useEffect(() => {
    hereRef.current = true;
    return () => {
      hereRef.current = false;
    };
  }, []);

  async function befriend() {
    setBusy(true);
    try {
      const result = await sendFriendRequest(userId, invite).catch((cause: unknown) => {
        // The first try may have arrived: asking again then says so.
        if (answerLost(cause)) return sendFriendRequest(userId, invite);
        throw cause;
      });
      if (result.status === 'ACCEPTED') {
        onRelationshipChange('friends');
        notify(`You and ${username} are now friends.`, 'success');
      } else {
        onRelationshipChange('pending_outgoing');
        notify(`Friend request sent to ${username}.`, 'success');
      }
    } catch (cause) {
      const code = cause instanceof ApiError ? cause.body?.code : null;
      if (code === 'ALREADY_PENDING') {
        onRelationshipChange('pending_outgoing');
        notify(`Friend request sent to ${username}.`, 'success');
        return;
      }
      if (code === 'ALREADY_FRIENDS') onRelationshipChange('friends');
      notify(errorMessage(cause, 'Could not send the friend request.'), 'error');
    } finally {
      setInviteUsed(true);
      setBusy(false);
    }
  }

  async function challenge() {
    if (challenging) return;
    setAsking(false);
    setChallenging(true);
    try {
      const result = await battleRequest<{ id: string }>(
        '/api/battles',
        { opponentId: userId },
        'POST',
      );
      if (hereRef.current) router.push(`/battle/${encodeURIComponent(result.id)}`);
      else notify('Your battle is ready on the Battle page.', 'success');
    } catch (cause) {
      notify(errorMessage(cause, 'Could not send the challenge.'), 'error');
      setChallenging(false);
    }
  }

  const friends = relationship === 'friends';
  // Arriving from a friend's invitation, becoming friends is what they came for.
  const invited = Boolean(invite) && !inviteUsed && relationship !== 'friends';
  // The server's answer wins when there is one: a player run by the game
  // takes no messages, even from friends.
  const canChallenge = contact ? contact.challenge === true : friends;
  const canMessage = contact ? contact.message === true : friends;

  const report = (
    <ReportButton title={`Report ${username}`} target={{ context: 'profile', userId }} />
  );

  if (relationship === 'blocked') {
    return (
      <div className="flex flex-wrap gap-2">
        <BlockPlayerButton userId={userId} username={username} blocked onChange={onBlockedChange} />
        {isBot ? null : report}
      </div>
    );
  }

  return (
    <div
      className="grid grid-cols-2 gap-2 sm:flex sm:flex-wrap [&>:first-child:nth-last-child(odd)]:col-span-2"
      aria-label={`Actions for ${username}`}
    >
      {canChallenge ? (
        <button
          type="button"
          onClick={() => setAsking(true)}
          disabled={challenging}
          className={
            invited ? 'btn-ghost !px-3 !py-1.5 text-sm' : 'btn-primary !px-3 !py-1.5 text-sm'
          }
        >
          {challenging ? (
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
          ) : (
            <Swords className="h-4 w-4" aria-hidden />
          )}
          Challenge
        </button>
      ) : null}
      {canMessage ? (
        <Link
          href={`/messages?with=${encodeURIComponent(userId)}`}
          className="btn-ghost !px-3 !py-1.5 text-sm"
        >
          <MessageCircle className="h-4 w-4" aria-hidden />
          Message
        </Link>
      ) : null}
      {friends ? null : relationship === 'pending_outgoing' && !invited ? (
        <button type="button" disabled className="btn-ghost !px-3 !py-1.5 text-sm">
          <Check className="h-4 w-4" aria-hidden />
          Request sent
        </button>
      ) : (
        <button
          type="button"
          onClick={() => void befriend()}
          disabled={busy}
          className={
            canChallenge && !invited
              ? 'btn-ghost !px-3 !py-1.5 text-sm'
              : 'btn-primary !px-3 !py-1.5 text-sm'
          }
        >
          {busy ? (
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
          ) : (
            <UserPlus className="h-4 w-4" aria-hidden />
          )}
          {relationship === 'pending_incoming' ? 'Accept friend request' : 'Add friend'}
        </button>
      )}
      {/* A friend who cannot be challenged is suspended, and takes no trade either. */}
      {friends && canChallenge ? (
        <button
          type="button"
          onClick={() => setTrading(true)}
          className="btn-ghost !px-3 !py-1.5 text-sm"
        >
          <Send className="h-4 w-4" aria-hidden />
          Propose a trade
        </button>
      ) : null}

      <BlockPlayerButton
        userId={userId}
        username={username}
        blocked={false}
        onChange={onBlockedChange}
      />
      {isBot ? null : report}

      {asking ? (
        <ConfirmDialog
          title={`Challenge ${username} to a battle?`}
          confirmLabel="Challenge"
          onConfirm={() => void challenge()}
          onCancel={() => setAsking(false)}
        >
          {isBot ? null : 'This uses one of your daily challenges.'}
        </ConfirmDialog>
      ) : null}

      {trading && friends ? (
        <TradeProposalModal
          receiverId={userId}
          receiverUsername={username}
          onClose={() => setTrading(false)}
          onCreated={(outcome) => {
            setTrading(false);
            const notice = sentOfferNotice(outcome, username);
            notify(notice.message, notice.kind);
            if (outcome === 'ACCEPTED') void refreshPlayer();
          }}
        />
      ) : null}
    </div>
  );
}
