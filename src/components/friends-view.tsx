'use client';

/**
 * components/friends-view.tsx
 * ---------------------------------------------------------------------------
 * Friends: pending requests both ways, the mutual roster with online dots,
 * and adding by username lookup.
 *
 * Each friend row links to a duel challenge (`/duels?rival=…`, prefilled)
 * and to a whisper thread (`/messages?with=…`). Unfriending deletes the row
 * outright, so a future request starts clean.
 */

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useSession } from 'next-auth/react';
import { Check, Loader2, LogIn, Search, Swords, UserPlus, UserRound, Users, X } from 'lucide-react';

import {
  errorMessage,
  listFriends,
  lookupPlayer,
  removeFriend,
  respondFriendRequest,
  sendFriendRequest,
  type FriendRequestView,
  type FriendView,
} from '@/lib/api-client';
import { cn } from '@/lib/cn';

import { useToast } from './toast-provider';

export function FriendsView() {
  const { data: session, status } = useSession();
  const { notify } = useToast();

  const [friends, setFriends] = useState<FriendView[]>([]);
  const [incoming, setIncoming] = useState<FriendRequestView[]>([]);
  const [outgoing, setOutgoing] = useState<FriendRequestView[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [username, setUsername] = useState('');
  const [isWorking, setIsWorking] = useState(false);

  const refresh = useCallback(async () => {
    try {
      const result = await listFriends();
      setFriends(result.friends);
      setIncoming(result.incoming);
      setOutgoing(result.outgoing);
    } catch (cause) {
      notify(errorMessage(cause, 'Could not load friends.'));
    } finally {
      setIsLoading(false);
    }
  }, [notify]);

  useEffect(() => {
    if (status === 'authenticated') void refresh();
  }, [status, refresh]);

  async function add() {
    const name = username.trim();
    if (!name || isWorking) return;
    setIsWorking(true);
    try {
      const player = await lookupPlayer(name);
      if (player.isSelf) {
        notify('You cannot befriend yourself.');
        return;
      }
      const result = await sendFriendRequest(player.id);
      notify(
        result.status === 'ACCEPTED'
          ? `You and ${player.username} are now friends.`
          : `Friend request sent to ${player.username}.`,
        'success',
      );
      setUsername('');
      await refresh();
    } catch (cause) {
      notify(errorMessage(cause, 'Could not send the request.'));
    } finally {
      setIsWorking(false);
    }
  }

  async function answer(friendshipId: string, action: 'ACCEPT' | 'REJECT') {
    try {
      await respondFriendRequest(friendshipId, action);
      notify(action === 'ACCEPT' ? 'Friend added.' : 'Request declined.', 'success');
      await refresh();
    } catch (cause) {
      notify(errorMessage(cause, 'Could not answer the request.'));
    }
  }

  async function unfriend(friendshipId: string, name: string) {
    try {
      await removeFriend(friendshipId);
      notify(`Unfriended ${name}.`, 'success');
      await refresh();
    } catch (cause) {
      notify(errorMessage(cause, 'Could not remove that friend.'));
    }
  }

  if (status === 'loading') {
    return (
      <div className="panel flex h-48 items-center justify-center" aria-busy="true">
        <Loader2 className="h-5 w-5 animate-spin text-slate-500" aria-hidden />
        <span className="sr-only">Checking your session</span>
      </div>
    );
  }

  if (!session?.user) {
    return (
      <div className="panel flex flex-col items-center gap-4 px-6 py-16 text-center">
        <Users className="h-10 w-10 text-slate-600" aria-hidden />
        <div>
          <h2 className="text-lg font-semibold text-white">Sign in to see friends</h2>
          <p className="mx-auto mt-1 max-w-md text-sm text-slate-400">
            Friend requests, online status and duels live on your account.
          </p>
        </div>
        <Link href="/login?callbackUrl=/friends" className="btn-primary">
          <LogIn className="h-4 w-4" aria-hidden />
          Sign in
        </Link>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* ---------------------------------------------------------- Add */}
      <form
        className="panel flex gap-2 p-4"
        onSubmit={(event) => {
          event.preventDefault();
          void add();
        }}
      >
        <div className="relative min-w-0 flex-1">
          <Search
            className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-500"
            aria-hidden
          />
          <input
            type="text"
            value={username}
            onChange={(event) => setUsername(event.target.value)}
            placeholder="Username…"
            aria-label="Username"
            className="w-full rounded-lg border border-surface-border bg-surface-sunken py-2 pl-8 pr-3 text-sm text-slate-100 placeholder:text-slate-600 focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500"
          />
        </div>
        <button type="submit" disabled={isWorking || !username.trim()} className="btn-primary">
          {isWorking ? (
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
          ) : (
            <UserPlus className="h-4 w-4" aria-hidden />
          )}
          Add friend
        </button>
      </form>

      {isLoading ? (
        <div className="panel flex h-48 items-center justify-center" aria-busy="true">
          <Loader2 className="h-5 w-5 animate-spin text-slate-500" aria-hidden />
          <span className="sr-only">Loading friends</span>
        </div>
      ) : (
        <>
          {/* ------------------------------------------------------ Incoming */}
          {incoming.length > 0 ? (
            <section className="panel space-y-2 p-4" aria-label="Incoming requests">
              <h2 className="text-sm font-semibold text-white">
                Requests for you ({incoming.length})
              </h2>
              <ul className="space-y-2">
                {incoming.map((request) => (
                  <li
                    key={request.friendshipId}
                    className="flex items-center gap-3 rounded-lg bg-surface-sunken px-3 py-2 ring-1 ring-surface-border"
                  >
                    <Avatar username={request.username} src={request.avatar} />
                    <span className="min-w-0 flex-1 truncate text-sm text-slate-200">
                      {request.username}
                    </span>
                    <button
                      type="button"
                      onClick={() => void answer(request.friendshipId, 'ACCEPT')}
                      className="btn-primary !px-3 !py-1.5 text-xs"
                    >
                      <Check className="h-3.5 w-3.5" aria-hidden />
                      Accept
                    </button>
                    <button
                      type="button"
                      onClick={() => void answer(request.friendshipId, 'REJECT')}
                      className="btn-ghost !px-3 !py-1.5 text-xs"
                    >
                      <X className="h-3.5 w-3.5" aria-hidden />
                      Decline
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          ) : null}

          {/* ------------------------------------------------------ Roster */}
          <section className="panel space-y-2 p-4" aria-label="Friends">
            <h2 className="text-sm font-semibold text-white">Friends ({friends.length})</h2>
            {friends.length > 0 ? (
              <ul className="space-y-2">
                {friends.map((friend) => (
                  <li
                    key={friend.friendshipId}
                    className="flex items-center gap-3 rounded-lg bg-surface-sunken px-3 py-2 ring-1 ring-surface-border"
                  >
                    <span className="relative shrink-0">
                      <Avatar username={friend.username} src={friend.avatar} />
                      <span
                        aria-label={friend.online ? 'Online' : 'Offline'}
                        title={friend.online ? 'Online' : 'Offline'}
                        className={cn(
                          'absolute -bottom-0.5 -right-0.5 h-3 w-3 rounded-full ring-2 ring-surface-sunken',
                          friend.online ? 'bg-emerald-400' : 'bg-slate-600',
                        )}
                      />
                    </span>
                    <span className="min-w-0 flex-1 truncate text-sm text-slate-200">
                      {friend.username}
                    </span>
                    <Link
                      href={`/duels?rival=${encodeURIComponent(friend.username)}`}
                      className="btn-ghost !px-3 !py-1.5 text-xs"
                      title={`Challenge ${friend.username} to a duel`}
                    >
                      <Swords className="h-3.5 w-3.5" aria-hidden />
                      Duel
                    </Link>
                    <Link
                      href={`/messages?with=${friend.userId}`}
                      className="btn-ghost !px-3 !py-1.5 text-xs"
                      title={`Message ${friend.username}`}
                    >
                      Whisper
                    </Link>
                    <button
                      type="button"
                      onClick={() => void unfriend(friend.friendshipId, friend.username)}
                      className="rounded-lg p-1.5 text-slate-500 transition-colors hover:text-red-300"
                      title={`Unfriend ${friend.username}`}
                      aria-label={`Unfriend ${friend.username}`}
                    >
                      <X className="h-4 w-4" aria-hidden />
                    </button>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="py-4 text-center text-sm text-slate-500">
                No friends yet — look one up above. A reverse request accepts instantly.
              </p>
            )}
          </section>

          {/* ------------------------------------------------------ Outgoing */}
          {outgoing.length > 0 ? (
            <section className="panel space-y-2 p-4" aria-label="Sent requests">
              <h2 className="text-sm font-semibold text-white">
                Waiting on them ({outgoing.length})
              </h2>
              <ul className="space-y-2">
                {outgoing.map((request) => (
                  <li
                    key={request.friendshipId}
                    className="flex items-center gap-3 rounded-lg bg-surface-sunken px-3 py-2 text-sm text-slate-400 ring-1 ring-surface-border"
                  >
                    <Avatar username={request.username} src={request.avatar} />
                    <span className="min-w-0 flex-1 truncate">{request.username}</span>
                    <button
                      type="button"
                      onClick={() => void unfriend(request.friendshipId, request.username)}
                      className="btn-ghost !px-3 !py-1.5 text-xs"
                    >
                      Withdraw
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          ) : null}
        </>
      )}
    </div>
  );
}

function Avatar({ username, src }: { username: string; src: string | null }) {
  if (src) {
    return (
      // eslint-disable-next-line @next/next/no-img-element -- user-supplied remote URL
      <img
        src={src}
        alt=""
        width={32}
        height={32}
        className="h-8 w-8 shrink-0 rounded-full object-cover ring-1 ring-surface-border"
      />
    );
  }
  return (
    <span
      aria-hidden
      className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-blue-600/30 text-xs font-semibold uppercase text-blue-200 ring-1 ring-blue-500/40"
    >
      {username.charAt(0) || <UserRound className="h-3 w-3" />}
    </span>
  );
}
