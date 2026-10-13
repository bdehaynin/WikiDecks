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
import { Check, Loader2, LogIn, Search, Share2, Swords, UserPlus, Users, X } from 'lucide-react';

import {
  errorMessage,
  listFriends,
  removeFriend,
  respondFriendRequest,
  searchPlayers,
  sendFriendRequest,
  type FriendRequestView,
  type FriendListKind,
  type FriendView,
  type PlayerSearchMatch,
} from '@/lib/api-client';
import { cn } from '@/lib/cn';
import { buildProfileShareUrl, copyTextToClipboard } from '@/lib/share';

import { useToast } from './toast-provider';
import { UserAvatar } from './user-avatar';

const EMPTY_NEXT_CURSORS: Record<FriendListKind, string | null> = {
  friends: null,
  incoming: null,
  outgoing: null,
};

export function FriendsView() {
  const { data: session, status } = useSession();
  const { notify } = useToast();

  const [friends, setFriends] = useState<FriendView[]>([]);
  const [incoming, setIncoming] = useState<FriendRequestView[]>([]);
  const [outgoing, setOutgoing] = useState<FriendRequestView[]>([]);
  const [nextCursors, setNextCursors] = useState(EMPTY_NEXT_CURSORS);
  const [loadingMore, setLoadingMore] = useState<FriendListKind | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<PlayerSearchMatch[] | null>(null);
  const [isSearching, setIsSearching] = useState(false);
  const [isWorking, setIsWorking] = useState(false);

  const refresh = useCallback(async () => {
    try {
      const result = await listFriends();
      setFriends(result.friends);
      setIncoming(result.incoming);
      setOutgoing(result.outgoing);
      setNextCursors(result.nextCursors ?? EMPTY_NEXT_CURSORS);
    } catch (cause) {
      notify(errorMessage(cause, 'Could not load friends.'));
    } finally {
      setIsLoading(false);
    }
  }, [notify]);

  async function loadMore(kind: FriendListKind) {
    const cursor = nextCursors[kind];
    if (!cursor || loadingMore) return;
    setLoadingMore(kind);
    try {
      const result = await listFriends({ [kind]: cursor });
      if (kind === 'friends') {
        setFriends((current) => appendUnique(current, result.friends, (row) => row.friendshipId));
      } else if (kind === 'incoming') {
        setIncoming((current) => appendUnique(current, result.incoming, (row) => row.friendshipId));
      } else {
        setOutgoing((current) => appendUnique(current, result.outgoing, (row) => row.friendshipId));
      }
      setNextCursors((current) => ({
        ...current,
        [kind]: result.nextCursors?.[kind] ?? null,
      }));
    } catch (cause) {
      notify(errorMessage(cause, 'Could not load more friends.'));
    } finally {
      setLoadingMore(null);
    }
  }

  useEffect(() => {
    if (status === 'authenticated') void refresh();
  }, [status, refresh]);

  async function search(event?: React.FormEvent) {
    event?.preventDefault();
    const q = query.trim();
    if (q.length < 2 || isSearching) return;
    setIsSearching(true);
    try {
      const found = await searchPlayers(q);
      setResults(found.players);
    } catch (cause) {
      notify(errorMessage(cause, 'Could not search players.'));
    } finally {
      setIsSearching(false);
    }
  }

  async function add(playerId: string, username: string) {
    if (isWorking) return;
    setIsWorking(true);
    try {
      const result = await sendFriendRequest(playerId);
      notify(
        result.status === 'ACCEPTED'
          ? `You and ${username} are now friends.`
          : `Friend request sent to ${username}.`,
        'success',
      );
      // Refresh both the roster and the result rows (relationship flips).
      await Promise.all([refresh(), search()]);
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
      {/* -------------------------------------------------------- Search */}
      <form
        className="panel space-y-3 p-4"
        onSubmit={(event) => {
          void search(event);
        }}
      >
        <div className="flex gap-2">
          <div className="relative min-w-0 flex-1">
            <Search
              className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-500"
              aria-hidden
            />
            <input
              type="text"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Search players…"
              aria-label="Search players"
              minLength={2}
              className="w-full rounded-lg border border-surface-border bg-surface-sunken py-2 pl-8 pr-3 text-sm text-slate-100 placeholder:text-slate-600 focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500"
            />
          </div>
          <button
            type="submit"
            disabled={isSearching || query.trim().length < 2}
            className="btn-primary"
          >
            {isSearching ? (
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
            ) : (
              <Search className="h-4 w-4" aria-hidden />
            )}
            Search
          </button>
        </div>

        {results !== null ? (
          results.length > 0 ? (
            <ul className="space-y-2">
              {results.map((player) => (
                <li
                  key={player.id}
                  className="flex flex-wrap items-center gap-3 rounded-lg bg-surface-sunken px-3 py-2 ring-1 ring-surface-border"
                >
                  <Link
                    href={`/profile?userId=${player.id}`}
                    title={`View ${player.username}'s profile`}
                    className="shrink-0 rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-400"
                  >
                    <UserAvatar
                      username={player.username}
                      src={player.avatar}
                      avatarCard={player.avatarCard}
                    />
                  </Link>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-medium text-slate-100">
                      {player.username}
                    </span>
                    <span className="block text-xs tabular-nums text-slate-500">
                      Lv {player.level} · {player.cards} card{player.cards === 1 ? '' : 's'}
                    </span>
                  </span>
                  <Link
                    href={`/profile?userId=${player.id}`}
                    className="btn-ghost !px-3 !py-1.5 text-xs"
                  >
                    View Profile
                  </Link>
                  <RelationshipAction
                    player={player}
                    disabled={isWorking}
                    onAdd={() => void add(player.id, player.username)}
                  />
                </li>
              ))}
            </ul>
          ) : (
            <p className="rounded-lg bg-surface-sunken px-3 py-4 text-center text-xs text-slate-500 ring-1 ring-surface-border">
              No players match that search.
            </p>
          )
        ) : null}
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
                Requests for you ({incoming.length}
                {nextCursors.incoming ? '+' : ''})
              </h2>
              <ul className="space-y-2">
                {incoming.map((request) => (
                  <li
                    key={request.friendshipId}
                    className="flex items-center gap-3 rounded-lg bg-surface-sunken px-3 py-2 ring-1 ring-surface-border"
                  >
                    <Link
                      href={`/profile?userId=${request.userId}`}
                      title={`View ${request.username}'s profile`}
                      className="flex min-w-0 flex-1 items-center gap-3 rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-400"
                    >
                      <UserAvatar
                        username={request.username}
                        src={request.avatar}
                        avatarCard={request.avatarCard}
                      />
                      <span className="min-w-0 flex-1 truncate text-sm text-slate-200 hover:text-white">
                        {request.username}
                      </span>
                    </Link>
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
              {nextCursors.incoming ? (
                <LoadMoreButton
                  loading={loadingMore === 'incoming'}
                  onClick={() => void loadMore('incoming')}
                  label="Load more requests"
                />
              ) : null}
            </section>
          ) : null}

          {/* ------------------------------------------------------ Roster */}
          <section className="panel space-y-2 p-4" aria-label="Friends">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-sm font-semibold text-white">
                Friends ({friends.length}
                {nextCursors.friends ? '+' : ''})
              </h2>
              {session?.user ? <ShareProfileButton userId={session.user.id} /> : null}
            </div>
            {friends.length > 0 ? (
              <ul className="space-y-2">
                {friends.map((friend) => (
                  <li
                    key={friend.friendshipId}
                    className="flex items-center gap-3 rounded-lg bg-surface-sunken px-3 py-2 ring-1 ring-surface-border"
                  >
                    <Link
                      href={`/profile?userId=${friend.userId}`}
                      title={`View ${friend.username}'s profile`}
                      className="flex min-w-0 flex-1 items-center gap-3 rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-400"
                    >
                      <span className="relative shrink-0">
                        <UserAvatar
                          username={friend.username}
                          src={friend.avatar}
                          avatarCard={friend.avatarCard}
                        />
                        <span
                          aria-label={friend.online ? 'Online' : 'Offline'}
                          title={friend.online ? 'Online' : 'Offline'}
                          className={cn(
                            'absolute -bottom-0.5 -right-0.5 h-3 w-3 rounded-full ring-2 ring-surface-sunken',
                            friend.online ? 'bg-emerald-400' : 'bg-slate-600',
                          )}
                        />
                      </span>
                      <span className="min-w-0 flex-1 truncate text-sm text-slate-200 hover:text-white">
                        {friend.username}
                      </span>
                    </Link>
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
                No friends yet - look one up above. A reverse request accepts instantly.
              </p>
            )}
            {nextCursors.friends ? (
              <LoadMoreButton
                loading={loadingMore === 'friends'}
                onClick={() => void loadMore('friends')}
                label="Load more friends"
              />
            ) : null}
          </section>

          {/* ------------------------------------------------------ Outgoing */}
          {outgoing.length > 0 ? (
            <section className="panel space-y-2 p-4" aria-label="Sent requests">
              <h2 className="text-sm font-semibold text-white">
                Waiting on them ({outgoing.length}
                {nextCursors.outgoing ? '+' : ''})
              </h2>
              <ul className="space-y-2">
                {outgoing.map((request) => (
                  <li
                    key={request.friendshipId}
                    className="flex items-center gap-3 rounded-lg bg-surface-sunken px-3 py-2 text-sm text-slate-400 ring-1 ring-surface-border"
                  >
                    <Link
                      href={`/profile?userId=${request.userId}`}
                      title={`View ${request.username}'s profile`}
                      className="flex min-w-0 flex-1 items-center gap-3 rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-400"
                    >
                      <UserAvatar
                        username={request.username}
                        src={request.avatar}
                        avatarCard={request.avatarCard}
                      />
                      <span className="min-w-0 flex-1 truncate hover:text-slate-200">
                        {request.username}
                      </span>
                    </Link>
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
              {nextCursors.outgoing ? (
                <LoadMoreButton
                  loading={loadingMore === 'outgoing'}
                  onClick={() => void loadMore('outgoing')}
                  label="Load more sent requests"
                />
              ) : null}
            </section>
          ) : null}
        </>
      )}
    </div>
  );
}

function appendUnique<T>(current: T[], page: T[], getId: (row: T) => string): T[] {
  const seen = new Set(current.map(getId));
  return [...current, ...page.filter((row) => !seen.has(getId(row)))];
}

function LoadMoreButton({
  loading,
  onClick,
  label,
}: {
  loading: boolean;
  onClick: () => void;
  label: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={loading}
      className="btn-ghost mx-auto mt-2 flex !px-3 !py-1.5 text-xs"
    >
      {loading ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden /> : null}
      {loading ? 'Loading…' : label}
    </button>
  );
}

/**
 * Copy the caller's public profile link (`/profile?userId=…`) to the
 * clipboard, toasting the outcome in French per the share spec.
 */
function ShareProfileButton({ userId }: { userId: string }) {
  const { notify } = useToast();
  const [isSharing, setIsSharing] = useState(false);

  async function share() {
    if (isSharing) return;
    const url = buildProfileShareUrl(window.location.origin, userId);
    if (!url) {
      notify('Could not build your profile link.');
      return;
    }
    setIsSharing(true);
    try {
      const copied = await copyTextToClipboard(url);
      notify(
        copied ? 'Link copied to clipboard!' : 'Copy failed - long-press the link instead.',
        copied ? 'success' : undefined,
      );
    } finally {
      setIsSharing(false);
    }
  }

  return (
    <button
      type="button"
      onClick={() => void share()}
      disabled={isSharing}
      className="btn-ghost !px-3 !py-1.5 text-xs"
      title="Copy your public profile link"
    >
      <Share2 className="h-3.5 w-3.5" aria-hidden />
      Share
    </button>
  );
}

function RelationshipAction({
  player,
  disabled,
  onAdd,
}: {
  player: PlayerSearchMatch;
  disabled: boolean;
  onAdd: () => void;
}) {
  switch (player.relationship) {
    case 'self':
      return <span className="text-xs text-slate-500">That&apos;s you</span>;
    case 'friends':
      return <span className="text-xs font-medium text-emerald-300">Friends</span>;
    case 'pending_out':
      return <span className="text-xs text-slate-500">Request sent</span>;
    case 'pending_in':
      return (
        <Link href="/friends" className="text-xs font-medium text-blue-400 hover:text-blue-300">
          Answer below
        </Link>
      );
    case 'none':
    default:
      return (
        <button
          type="button"
          onClick={onAdd}
          disabled={disabled}
          className="btn-primary !px-3 !py-1.5 text-xs"
        >
          <UserPlus className="h-3.5 w-3.5" aria-hidden />
          Add Friend
        </button>
      );
  }
}
