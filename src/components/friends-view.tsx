'use client';

/**
 * components/friends-view.tsx
 * ---------------------------------------------------------------------------
 * Friends: pending requests both ways, the mutual roster with online dots,
 * and adding by username lookup.
 *
 * Each friend row can challenge that friend to a battle, offer a trade, and links to a
 * whisper thread (`/messages?with=…`). Unfriending deletes the row outright, so a future request starts clean.
 */

import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useSession } from 'next-auth/react';
import {
  ArrowLeftRight,
  Check,
  Loader2,
  LogIn,
  MessageCircle,
  QrCode,
  Search,
  Share2,
  Swords,
  UserPlus,
  Users,
  UsersRound,
  X,
} from 'lucide-react';

import {
  ApiError,
  errorMessage,
  listFriends,
  removeFriend,
  respondFriendRequest,
  searchPlayers,
  sendFriendRequest,
  type FriendRequestView,
  type FriendListKind,
  type FriendView,
  type KnownPlayerView,
  type PlayerSearchMatch,
} from '@/lib/api-client';
import { keepAnswer, lastAnswer } from '@/lib/last-answer';
import { cn } from '@/lib/cn';
import { useVisiblePolling } from '@/lib/use-visible-polling';
import { FRIENDS_CHANGED_EVENT } from '@/lib/rewards-events';
import { buildProfileShareUrl, profilePathIn, shareLink } from '@/lib/share';

import { ConfirmDialog } from './confirm-dialog';
import { LoadError } from './load-error';
import { NOTICE_OPENED_EVENT } from '@/lib/notice-opened-event';
import { useToast } from './toast-provider';
import { TradeWith } from './trade-with';
import { UserAvatar } from './user-avatar';

const QrWindow = dynamic(() => import('./qr-window').then((mod) => mod.QrWindow), { ssr: false });

/** A long list would push the week's news far down a phone. Who is online comes first. */
const FRIENDS_SHOWN_FIRST = 10;

const EMPTY_NEXT_CURSORS: Record<FriendListKind, string | null> = {
  friends: null,
  incoming: null,
  outgoing: null,
};

interface SeenFriends {
  friends: FriendView[];
  incoming: FriendRequestView[];
  outgoing: FriendRequestView[];
  known: KnownPlayerView[];
  nextCursors: Record<FriendListKind, string | null>;
}

export function FriendsView({ children }: { children?: ReactNode } = {}) {
  const { data: session, status } = useSession();
  const { notify } = useToast();
  const router = useRouter();

  // The lists as last seen, while they are read again.
  const playerId = session?.user?.id;
  const [seen] = useState(() => lastAnswer<SeenFriends>('friends', playerId));
  const [showAllFriends, setShowAllFriends] = useState(false);
  const [friends, setFriends] = useState<FriendView[]>(seen?.friends ?? []);
  const [incoming, setIncoming] = useState<FriendRequestView[]>(seen?.incoming ?? []);
  const [outgoing, setOutgoing] = useState<FriendRequestView[]>(seen?.outgoing ?? []);
  const [known, setKnown] = useState<KnownPlayerView[]>(seen?.known ?? []);
  const [nextCursors, setNextCursors] = useState(seen?.nextCursors ?? EMPTY_NEXT_CURSORS);
  const [inviteCode, setInviteCode] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState<FriendListKind | null>(null);
  const [isLoading, setIsLoading] = useState(!seen);
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<PlayerSearchMatch[] | null>(null);
  const [isSearching, setIsSearching] = useState(false);
  const [isWorking, setIsWorking] = useState(false);
  const [tradingWith, setTradingWith] = useState<FriendView | null>(null);
  const [unfriending, setUnfriending] = useState<FriendView | null>(null);

  const [loadError, setLoadError] = useState<string | null>(null);
  const loadedRef = useRef(seen !== null);
  useEffect(() => {
    if (!loadedRef.current) return;
    keepAnswer('friends', playerId, {
      friends,
      incoming,
      outgoing,
      known,
      nextCursors,
    } satisfies SeenFriends);
  }, [friends, incoming, outgoing, known, nextCursors, playerId]);
  const pagesRef = useRef({ friends: 1, incoming: 1, outgoing: 1 });

  const lastRead = useRef(0);

  const read = useCallback(async () => {
    const number = ++lastRead.current;
    try {
      const result = await listFriends();
      const cursors = { ...(result.nextCursors ?? EMPTY_NEXT_CURSORS) };
      const rows = {
        friends: result.friends,
        incoming: result.incoming,
        outgoing: result.outgoing,
      };
      // Pages opened with "Load more" are read again too, so the lists keep their length.
      for (const kind of ['friends', 'incoming', 'outgoing'] as const) {
        for (let page = 1; page < pagesRef.current[kind] && cursors[kind]; page += 1) {
          const more = await listFriends({ [kind]: cursors[kind] });
          Object.assign(rows, { [kind]: [...rows[kind], ...more[kind]] });
          cursors[kind] = more.nextCursors?.[kind] ?? null;
        }
      }
      // An answer that comes in after a newer one would bring back a request already dealt with.
      if (number !== lastRead.current) return;
      setFriends(rows.friends);
      setIncoming(rows.incoming);
      setOutgoing(rows.outgoing);
      setKnown(result.known ?? []);
      setInviteCode(result.inviteCode ?? null);
      setNextCursors(cursors);
      loadedRef.current = true;
      setLoadError(null);
    } finally {
      setIsLoading(false);
    }
  }, []);
  const refresh = useCallback(async () => {
    try {
      await read();
    } catch (cause) {
      const message = errorMessage(cause, 'Could not load friends.');
      if (loadedRef.current) notify(message);
      else setLoadError(message);
    }
  }, [read, notify]);
  // Requests and answers arrive while the page is open. A failed read stays quiet:
  // the next one follows.
  const poll = useCallback(async () => {
    if (loadedRef.current) await read();
    else await refresh();
  }, [read, refresh]);
  useVisiblePolling(poll, 20_000, status === 'authenticated');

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
      pagesRef.current[kind] += 1;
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
    if (status !== 'authenticated') return;
    const again = () => void refresh();
    window.addEventListener(NOTICE_OPENED_EVENT, again);
    return () => window.removeEventListener(NOTICE_OPENED_EVENT, again);
  }, [status, refresh]);

  async function search(event?: React.FormEvent) {
    event?.preventDefault();
    const q = query.trim();
    if (q.length < 2 || isSearching) return;
    // An invite link opens in the phone's browser, so players of the installed app paste it here.
    const invitedTo = profilePathIn(q);
    if (invitedTo) {
      router.push(invitedTo);
      return;
    }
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

  /** A player found above keeps the right button when the lists below change. */
  function markResult(playerId: string, relationship: PlayerSearchMatch['relationship']) {
    setResults(
      (current) =>
        current?.map((row) => (row.id === playerId ? { ...row, relationship } : row)) ?? null,
    );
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

  const answering = useRef(new Set<string>());
  const [answeringIds, setAnsweringIds] = useState<ReadonlySet<string>>(new Set());
  async function answer({ friendshipId, userId }: FriendRequestView, action: 'ACCEPT' | 'REJECT') {
    // A second tap does nothing.
    if (answering.current.has(friendshipId)) return;
    answering.current.add(friendshipId);
    setAnsweringIds(new Set(answering.current));
    try {
      await respondFriendRequest(friendshipId, action);
      notify(action === 'ACCEPT' ? 'Friend added.' : 'Request declined.', 'success');
      // Reading every loaded page again can take seconds: the row leaves now.
      setIncoming((current) => current.filter((row) => row.friendshipId !== friendshipId));
      markResult(userId, action === 'ACCEPT' ? 'friends' : 'none');
      void refresh();
    } catch (cause) {
      const gone = cause instanceof ApiError && [404, 410].includes(cause.status);
      notify(
        gone
          ? 'This request was withdrawn or already answered.'
          : errorMessage(cause, 'Could not answer the request.'),
      );
      if (gone) await refresh();
    } finally {
      answering.current.delete(friendshipId);
      setAnsweringIds(new Set(answering.current));
    }
  }

  async function removeRelationship(
    { friendshipId, userId }: Pick<FriendView, 'friendshipId' | 'userId'>,
    successMessage: string,
    failureMessage: string,
    { pendingOnly = false } = {},
  ) {
    try {
      await removeFriend(friendshipId, { pendingOnly });
      window.dispatchEvent(new Event(FRIENDS_CHANGED_EVENT));
      notify(successMessage, 'success');
      markResult(userId, 'none');
      await refresh();
    } catch (cause) {
      const gone = cause instanceof ApiError && cause.status === 404;
      notify(
        !gone
          ? errorMessage(cause, failureMessage)
          : pendingOnly
            ? 'This request was already answered.'
            : 'You are no longer friends.',
      );
      if (gone || (cause instanceof ApiError && cause.status === 409)) await refresh();
    }
  }

  if (status === 'loading') {
    return (
      <div className="panel flex h-48 items-center justify-center" aria-busy="true">
        <Loader2 className="h-5 w-5 animate-spin text-ink-muted" aria-hidden />
        <span className="sr-only">Checking your session</span>
      </div>
    );
  }

  if (!session?.user) {
    return (
      <div className="panel flex flex-col items-center gap-4 px-6 py-16 text-center">
        <Users className="h-10 w-10 text-ink-muted" aria-hidden />
        <div>
          <h2 className="text-lg font-semibold text-ink">Sign in to see friends</h2>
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
        <div className="flex flex-wrap gap-2">
          <div className="relative min-w-[min(10rem,100%)] flex-1">
            <Search
              className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-muted"
              aria-hidden
            />
            <input
              type="text"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Search players…"
              aria-label="Search players"
              minLength={2}
              className="w-full rounded-lg border border-surface-border bg-surface-sunken py-2 pl-8 pr-3 text-sm text-ink-body placeholder:text-ink-muted focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500"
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
            <ul className="divide-y divide-surface-border last:-mb-2">
              {results.map((player) => (
                <li key={player.id} className="flex flex-wrap items-center gap-3 py-2.5">
                  <Link
                    prefetch={false}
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
                    <span
                      translate="no"
                      className="block truncate text-sm font-medium text-ink-body"
                    >
                      {player.username}
                    </span>
                    <span className="block truncate text-xs tabular-nums text-ink-muted">
                      {player.cards === null
                        ? 'Private profile'
                        : `${player.cards} card${player.cards === 1 ? '' : 's'}`}
                    </span>
                  </span>
                  <Link
                    prefetch={false}
                    href={`/profile?userId=${player.id}`}
                    className="btn-ghost !hidden !px-3 !py-1.5 text-xs sm:!inline-flex"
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
            <p className="rounded-lg bg-surface-sunken px-3 py-4 text-center text-xs text-ink-muted">
              No players match that search.
            </p>
          )
        ) : null}
      </form>

      {isLoading ? (
        <div className="panel flex h-48 items-center justify-center" aria-busy="true">
          <Loader2 className="h-5 w-5 animate-spin text-ink-muted" aria-hidden />
          <span className="sr-only">Loading friends</span>
        </div>
      ) : loadError ? (
        <LoadError
          message={loadError}
          onRetry={async () => {
            window.dispatchEvent(new Event(FRIENDS_CHANGED_EVENT));
            await refresh();
          }}
        />
      ) : (
        <>
          {/* ------------------------------------------------------ Incoming */}
          {incoming.length > 0 ? (
            <section className="panel space-y-2 p-4" aria-label="Incoming requests">
              <h2 className="text-sm font-semibold text-ink">
                Friend requests ({incoming.length}
                {nextCursors.incoming ? '+' : ''})
              </h2>
              <ul className="divide-y divide-surface-border last:-mb-2">
                {incoming.map((request) => (
                  <li
                    key={request.friendshipId}
                    className="flex flex-col gap-2 py-2.5 sm:flex-row sm:items-center sm:gap-3"
                  >
                    <Link
                      prefetch={false}
                      href={`/profile?userId=${request.userId}`}
                      title={`View ${request.username}'s profile`}
                      className="flex w-full min-w-0 flex-1 items-center gap-3 rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-400 sm:w-auto"
                    >
                      <UserAvatar
                        username={request.username}
                        src={request.avatar}
                        avatarCard={request.avatarCard}
                      />
                      <span
                        translate="no"
                        className="min-w-0 flex-1 truncate text-sm text-ink-body hover:text-ink"
                      >
                        {request.username}
                      </span>
                    </Link>
                    <div className="flex w-full items-center gap-2 sm:w-auto sm:shrink-0">
                      <button
                        type="button"
                        disabled={answeringIds.has(request.friendshipId)}
                        onClick={() => void answer(request, 'ACCEPT')}
                        className="btn-primary tap-area relative flex-1 justify-center !px-3 !py-1.5 text-xs sm:flex-none"
                      >
                        <Check className="h-3.5 w-3.5" aria-hidden />
                        Accept
                      </button>
                      <button
                        type="button"
                        disabled={answeringIds.has(request.friendshipId)}
                        onClick={() => void answer(request, 'REJECT')}
                        className="btn-ghost tap-area relative flex-1 justify-center !px-3 !py-1.5 text-xs sm:flex-none"
                      >
                        <X className="h-3.5 w-3.5" aria-hidden />
                        Decline
                      </button>
                    </div>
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
              <h2 className="text-sm font-semibold text-ink">
                Friends
                {friends.length > 0
                  ? ` (${friends.length}${nextCursors.friends ? '+' : ''})`
                  : null}
              </h2>
              {friends.length > 0 ? (
                <InviteFriendButton userId={session.user.id} code={inviteCode} />
              ) : null}
            </div>
            {friends.length > 0 ? (
              <ul className="divide-y divide-surface-border last:-mb-2">
                {(showAllFriends ? friends : friends.slice(0, FRIENDS_SHOWN_FIRST)).map(
                  (friend) => (
                    <li
                      key={friend.friendshipId}
                      className="flex items-center gap-2 py-2.5 sm:gap-3"
                    >
                      <Link
                        prefetch={false}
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
                              'absolute -bottom-0.5 -right-0.5 h-3 w-3 rounded-full ring-2 ring-surface-raised',
                              friend.online ? 'bg-green-500' : 'bg-slate-400 dark:bg-slate-600',
                            )}
                          />
                        </span>
                        <span
                          translate="no"
                          className="line-clamp-2 min-w-0 flex-1 break-all text-sm text-ink-body hover:text-ink"
                        >
                          {friend.username}
                        </span>
                      </Link>
                      {/* Icons alone on phones, so a friend takes one line. */}
                      <div className="flex shrink-0 items-center gap-2">
                        <Link
                          prefetch={false}
                          href={`/battle?friend=${encodeURIComponent(friend.username)}`}
                          aria-label={`Battle ${friend.username}`}
                          className="btn-ghost tap-area relative !px-3 !py-1.5 text-xs max-sm:!p-2.5"
                        >
                          <Swords className="h-3.5 w-3.5 max-sm:h-4 max-sm:w-4" aria-hidden />
                          <span className="max-sm:hidden">Battle</span>
                        </Link>
                        {/* The narrowest phones have no room: the friend's profile offers it too. */}
                        <button
                          type="button"
                          onClick={() => setTradingWith(friend)}
                          aria-label={`Trade with ${friend.username}`}
                          className="btn-ghost tap-area relative !px-3 !py-1.5 text-xs max-sm:!p-2.5 max-[374px]:hidden"
                        >
                          <ArrowLeftRight
                            className="h-3.5 w-3.5 max-sm:h-4 max-sm:w-4"
                            aria-hidden
                          />
                          <span className="max-sm:hidden">Trade</span>
                        </button>
                        <Link
                          prefetch={false}
                          href={`/messages?with=${friend.userId}`}
                          aria-label={`Message ${friend.username}`}
                          className="btn-ghost tap-area relative !px-3 !py-1.5 text-xs max-sm:!p-2.5"
                        >
                          <MessageCircle
                            className="h-3.5 w-3.5 max-sm:h-4 max-sm:w-4"
                            aria-hidden
                          />
                          <span className="max-sm:hidden">Message</span>
                        </Link>
                        <button
                          type="button"
                          onClick={() => setUnfriending(friend)}
                          className="tap-area relative shrink-0 rounded-lg p-1.5 text-ink-muted transition-colors hover:text-red-300"
                          title={`Unfriend ${friend.username}`}
                          aria-label={`Unfriend ${friend.username}`}
                        >
                          <X className="h-4 w-4" aria-hidden />
                        </button>
                      </div>
                    </li>
                  ),
                )}
              </ul>
            ) : (
              <div className="flex flex-col items-center gap-2 px-4 py-6 text-center">
                <span className="grid h-12 w-12 place-items-center rounded-full bg-blue-500/15 text-blue-600 dark:text-blue-300">
                  <UsersRound className="h-6 w-6" aria-hidden />
                </span>
                <p className="text-sm font-semibold text-ink">Cards are better with friends</p>
                <p className="max-w-xs text-sm text-ink-muted">
                  Trade cards, battle each other and cheer their best pulls.
                </p>
                <InviteFriendButton userId={session.user.id} code={inviteCode} primary />
              </div>
            )}
            {!showAllFriends && friends.length > FRIENDS_SHOWN_FIRST ? (
              <button
                type="button"
                onClick={() => setShowAllFriends(true)}
                className="btn-ghost w-full text-sm"
              >
                Show {friends.length - FRIENDS_SHOWN_FIRST}
                {nextCursors.friends ? '+' : ''} more
              </button>
            ) : nextCursors.friends ? (
              <LoadMoreButton
                loading={loadingMore === 'friends'}
                onClick={() => void loadMore('friends')}
                label="Load more friends"
              />
            ) : null}
          </section>

          {/* ------------------------------------------- Friends of friends */}
          {known.length > 0 ? (
            <section className="panel space-y-2 p-4" aria-label="Friends of your friends">
              <h2 className="text-sm font-semibold text-ink">Friends of your friends</h2>
              <ul className="divide-y divide-surface-border last:-mb-2">
                {known.map((player) => (
                  <li key={player.userId} className="flex items-center gap-3 py-2.5">
                    <Link
                      prefetch={false}
                      href={`/profile?userId=${player.userId}`}
                      title={`View ${player.username}'s profile`}
                      className="flex min-w-0 flex-1 items-center gap-3 rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-400"
                    >
                      <UserAvatar
                        username={player.username}
                        src={player.avatar}
                        avatarCard={player.avatarCard}
                      />
                      <span translate="no" className="min-w-0 flex-1">
                        <span className="block truncate text-sm text-ink-body hover:text-ink">
                          {player.username}
                        </span>
                        <span className="block truncate text-xs text-ink-muted">
                          Friends with {namesInShort(player.through)}
                        </span>
                      </span>
                    </Link>
                    <button
                      type="button"
                      onClick={() => void add(player.userId, player.username)}
                      disabled={isWorking}
                      aria-label={`Add ${player.username} as a friend`}
                      className="btn-primary tap-area relative shrink-0 !px-3 !py-1.5 text-xs"
                    >
                      <UserPlus className="h-3.5 w-3.5" aria-hidden />
                      Add
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          ) : null}

          {/* ------------------------------------------------------ Outgoing */}
          {outgoing.length > 0 ? (
            <section className="panel space-y-2 p-4" aria-label="Sent requests">
              <h2 className="text-sm font-semibold text-ink">
                Sent requests ({outgoing.length}
                {nextCursors.outgoing ? '+' : ''})
              </h2>
              <ul className="divide-y divide-surface-border last:-mb-2">
                {outgoing.map((request) => (
                  <li
                    key={request.friendshipId}
                    className="flex items-center gap-3 py-2.5 text-sm text-ink-muted"
                  >
                    <Link
                      prefetch={false}
                      href={`/profile?userId=${request.userId}`}
                      title={`View ${request.username}'s profile`}
                      className="flex w-full min-w-0 flex-1 items-center gap-3 rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-400 sm:w-auto"
                    >
                      <UserAvatar
                        username={request.username}
                        src={request.avatar}
                        avatarCard={request.avatarCard}
                      />
                      <span translate="no" className="min-w-0 flex-1 truncate hover:text-ink-body">
                        {request.username}
                      </span>
                    </Link>
                    <button
                      type="button"
                      onClick={() =>
                        void removeRelationship(
                          request,
                          'Friend request withdrawn.',
                          'Could not withdraw that request.',
                          { pendingOnly: true },
                        )
                      }
                      className="btn-ghost tap-area relative shrink-0 !px-3 !py-1.5 text-xs"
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
      {/* Shown with the lists: arriving first, it would be pushed off screen by them. */}
      {children ? <div hidden={isLoading}>{children}</div> : null}
      {tradingWith ? <TradeWith player={tradingWith} onClose={() => setTradingWith(null)} /> : null}

      {unfriending ? (
        <ConfirmDialog
          title={`Remove ${unfriending.username} from your friends?`}
          confirmLabel="Remove"
          danger
          onCancel={() => setUnfriending(null)}
          onConfirm={() => {
            setUnfriending(null);
            void removeRelationship(
              unfriending,
              `Unfriended ${unfriending.username}.`,
              'Could not remove that friend.',
            );
          }}
        />
      ) : null}
    </div>
  );
}

/** "Ann", "Ann and Ben", "Ann and 3 others". */
function namesInShort([first = '', second, ...rest]: string[]): string {
  if (!second) return first;
  return rest.length === 0 ? `${first} and ${second}` : `${first} and ${rest.length + 1} others`;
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
 * Sends the caller's profile link (`/profile?userId=…`): the share sheet on
 * phones, a copied link elsewhere. Someone new gets a free pack from it, then
 * lands on the profile, where Add friend makes them friends at once: the sender
 * of the link has already said yes.
 */
function InviteFriendButton({
  userId,
  code,
  primary = false,
}: {
  userId: string;
  code: string | null;
  primary?: boolean;
}) {
  const { notify } = useToast();
  const { data: session } = useSession();
  const [isSharing, setIsSharing] = useState(false);
  const [scanning, setScanning] = useState<string | null>(null);

  function inviteUrl() {
    const url = buildProfileShareUrl(window.location.origin, userId, code);
    if (!url) notify('Could not build your invite link.');
    return url;
  }

  async function share() {
    if (isSharing) return;
    const url = inviteUrl();
    if (!url) return;
    setIsSharing(true);
    try {
      const outcome = await shareLink({
        title: 'WikiDecks',
        text: 'Collect Wikipedia cards with me on WikiDecks',
        url,
      });
      if (outcome === 'copied') notify('Invite link copied. Send it to a friend.', 'success');
      if (outcome === 'failed') notify(`Could not copy it. Your invite link: ${url}`);
    } finally {
      setIsSharing(false);
    }
  }

  const icon = primary ? 'h-4 w-4' : 'h-3.5 w-3.5';
  return (
    <div className={cn('flex gap-2', primary && 'mt-1')}>
      <button
        type="button"
        onClick={() => void share()}
        disabled={isSharing}
        className={primary ? 'btn-primary' : 'btn-ghost !px-3 !py-1.5 text-xs'}
      >
        <Share2 className={icon} aria-hidden />
        Invite a friend
      </button>
      <button
        type="button"
        onClick={() => setScanning(inviteUrl())}
        aria-label="Show my QR code"
        title="Show my QR code"
        className={primary ? 'btn-ghost' : 'btn-ghost !px-2 !py-1.5'}
      >
        <QrCode className={icon} aria-hidden />
      </button>
      {scanning ? (
        <QrWindow
          title="Scan to add me"
          url={scanning}
          caption={<span translate="no">{session?.user?.username}</span>}
          onClose={() => setScanning(null)}
        />
      ) : null}
    </div>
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
      return <span className="text-xs text-ink-muted">That&apos;s you</span>;
    case 'friends':
      return (
        <span className="text-xs font-medium text-emerald-700 dark:text-emerald-300">Friends</span>
      );
    case 'pending_out':
      return <span className="text-xs text-ink-muted">Request sent</span>;
    case 'pending_in':
      return (
        <Link href="/friends" className="text-xs font-medium text-ink-accent hover:underline">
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
