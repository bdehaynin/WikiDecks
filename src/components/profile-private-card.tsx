'use client';

/**
 * components/profile-private-card.tsx
 * ---------------------------------------------------------------------------
 * What a visitor sees on a profile limited to friends: whose it is and a way
 * to become friends (or to sign in first), instead of a bare error.
 */

import { useState } from 'react';
import Link from 'next/link';
import { Check, Loader2, Lock, LogIn, UserPlus } from 'lucide-react';

import {
  errorMessage,
  sendFriendRequest,
  type PrivateProfilePlayer,
  type ProfileRelationship,
} from '@/lib/api-client';
import { BlockPlayerButton } from './block-player-button';
import { ReportButton } from './report-dialog';
import { useToast } from './toast-provider';
import { UserAvatar } from './user-avatar';

export function ProfilePrivateCard({
  player,
  relationship,
  signedIn,
  invite = null,
  onChanged,
}: {
  player: PrivateProfilePlayer;
  relationship: ProfileRelationship | null;
  signedIn: boolean;
  /** The code of their own invite link, when the player came from it. */
  invite?: string | null;
  /** Called once the two players are friends, or blocked: the page loads again. */
  onChanged: () => void;
}) {
  const { notify } = useToast();
  const [tie, setTie] = useState<ProfileRelationship | null>(relationship);
  const [busy, setBusy] = useState(false);

  async function befriend() {
    setBusy(true);
    try {
      const result = await sendFriendRequest(player.id, invite);
      if (result.status === 'ACCEPTED') {
        notify(`You and ${player.username} are now friends.`, 'success');
        onChanged();
      } else {
        setTie('pending_outgoing');
        notify(`Friend request sent to ${player.username}.`, 'success');
      }
    } catch (cause) {
      notify(errorMessage(cause, 'Could not send the friend request.'), 'error');
    } finally {
      setBusy(false);
    }
  }

  const callbackUrl = `/profile?userId=${encodeURIComponent(player.id)}${invite ? `&invite=${encodeURIComponent(invite)}` : ''}`;

  return (
    <div className="panel flex flex-col items-center gap-4 px-6 py-12 text-center">
      <span className="relative">
        <UserAvatar
          username={player.username}
          src={null}
          avatarCard={null}
          size={64}
          roundedClass="rounded-2xl"
          textClassName="text-2xl"
        />
        <span className="absolute -bottom-1.5 -right-1.5 rounded-full bg-surface-raised p-1.5 text-ink-secondary ring-1 ring-surface-border">
          <Lock className="h-3.5 w-3.5" aria-hidden />
        </span>
      </span>
      <div>
        <h2 translate="no" className="text-lg font-semibold text-ink">
          {player.username}
        </h2>
        <p className="mx-auto mt-1 max-w-md text-sm text-ink-muted">
          This profile is private.
          {tie === 'blocked'
            ? ''
            : tie === 'pending_outgoing'
              ? ' Your friend request is on its way.'
              : ' Become friends to see their cards, showcase and wishlist.'}
        </p>
      </div>
      {!signedIn ? (
        <Link
          href={`/login?callbackUrl=${encodeURIComponent(callbackUrl)}`}
          className="btn-primary"
        >
          <LogIn className="h-4 w-4" aria-hidden />
          Sign in to add a friend
        </Link>
      ) : tie === 'blocked' ? null : tie === 'pending_outgoing' ? (
        <button type="button" disabled className="btn-ghost">
          <Check className="h-4 w-4" aria-hidden />
          Request sent
        </button>
      ) : (
        <button
          type="button"
          onClick={() => void befriend()}
          disabled={busy}
          className="btn-primary"
        >
          {busy ? (
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
          ) : (
            <UserPlus className="h-4 w-4" aria-hidden />
          )}
          {tie === 'pending_incoming' ? 'Accept friend request' : 'Add friend'}
        </button>
      )}
      {signedIn ? (
        <BlockPlayerButton
          userId={player.id}
          username={player.username}
          blocked={tie === 'blocked'}
          onChange={onChanged}
        />
      ) : null}
      {signedIn ? (
        <ReportButton
          title={`Report ${player.username}`}
          target={{ context: 'profile', userId: player.id }}
        />
      ) : null}
    </div>
  );
}
