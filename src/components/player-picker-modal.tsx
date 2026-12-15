'use client';

/**
 * components/player-picker-modal.tsx
 * ---------------------------------------------------------------------------
 * "Choose a player" - friends first, fuzzy search second.
 *
 * The roster loads on open so one click starts a trade with a friend;
 * typing (2+ chars) queries the player directory with a case-insensitive
 * substring match, so partial input like "uj" already surfaces "ujujujj…".
 * Exact-lookup is gone on purpose: every exact hit is also a substring
 * hit, and the directory answers with level and relationship context the
 * blind lookup never had. Clicking yourself is refused with feedback.
 */

import { useEffect, useState } from 'react';
import { Loader2, Search, X } from 'lucide-react';

import {
  errorMessage,
  listFriends,
  searchPlayers,
  type FriendView,
  type PlayerSearchMatch,
} from '@/lib/api-client';
import { cn } from '@/lib/cn';

import { useToast } from './toast-provider';
import { UserAvatar } from './user-avatar';
import { useDebouncedValue } from '@/lib/use-debounced-value';

export function PlayerPickerModal({
  onClose,
  onPick,
}: {
  onClose: () => void;
  onPick: (player: { id: string; username: string }) => void;
}) {
  const { notify } = useToast();
  const [friends, setFriends] = useState<FriendView[]>([]);
  const [query, setQuery] = useState('');
  const debounced = useDebouncedValue(query);
  const [results, setResults] = useState<PlayerSearchMatch[] | null>(null);
  const [isSearching, setIsSearching] = useState(false);

  useEffect(() => {
    let cancelled = false;
    void listFriends()
      .then((result) => {
        if (!cancelled) setFriends(result.friends);
      })
      .catch((cause: unknown) => {
        if (!cancelled) notify(errorMessage(cause, 'Could not load friends.'));
      });
    return () => {
      cancelled = true;
    };
  }, [notify]);

  useEffect(() => {
    if (debounced.length < 2) {
      setResults(null);
      return;
    }
    let cancelled = false;
    setIsSearching(true);
    void searchPlayers(debounced)
      .then((result) => {
        if (!cancelled) {
          const needle = debounced.toLocaleLowerCase();
          const ranked = result.players
            .map((player, index) => ({ player, index, name: player.username.toLocaleLowerCase() }))
            .sort((a, b) => {
              const rank = (name: string) =>
                name === needle
                  ? 0
                  : name.startsWith(needle)
                    ? 1
                    : Math.max(2, name.indexOf(needle) + 2);
              return rank(a.name) - rank(b.name) || a.index - b.index;
            })
            .map(({ player }) => player);
          setResults(ranked);
        }
      })
      .catch((cause: unknown) => {
        if (!cancelled) {
          notify(errorMessage(cause, 'Could not search players.'));
          setResults([]);
        }
      })
      .finally(() => {
        if (!cancelled) setIsSearching(false);
      });
    return () => {
      cancelled = true;
    };
  }, [debounced, notify]);

  function pick(player: FriendView | PlayerSearchMatch) {
    if ('relationship' in player && player.relationship === 'self') {
      notify('You cannot trade with yourself.');
      return;
    }
    onPick({ id: 'userId' in player ? player.userId : player.id, username: player.username });
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4"
      onClick={onClose}
      role="presentation"
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Find a player to trade with"
        className="panel max-h-[90vh] w-full max-w-md space-y-4 overflow-y-auto p-5"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="flex items-center justify-between">
          <h2 className="text-base font-semibold text-ink">Choose a player</h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="rounded-lg p-1.5 text-ink-muted transition-colors hover:bg-surface-raised hover:text-ink-body"
          >
            <X className="h-4 w-4" aria-hidden />
          </button>
        </div>

        <div className="relative">
          <Search
            className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-500"
            aria-hidden
          />
          <input
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search a nickname…"
            aria-label="Search players"
            className="w-full rounded-lg border border-surface-border bg-surface-sunken py-2 pl-8 pr-3 text-sm text-ink-body placeholder:text-slate-600 focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500"
          />
          {isSearching ? (
            <Loader2
              className="absolute right-2.5 top-1/2 h-4 w-4 -translate-y-1/2 animate-spin text-slate-500"
              aria-hidden
            />
          ) : null}
        </div>

        {results !== null ? (
          <SearchResults results={results} onPick={pick} />
        ) : (
          <section aria-label="Your friends">
            <h3 className="mb-1.5 text-[11px] font-medium uppercase tracking-wider text-slate-500">
              Your friends
            </h3>
            {friends.length > 0 ? (
              <ul className="space-y-1.5">
                {friends.map((friend) => (
                  <li key={friend.friendshipId}>
                    <button
                      type="button"
                      onClick={() => pick(friend)}
                      className="hover:bg-surface-raised/60 flex w-full items-center gap-2.5 rounded-lg bg-surface-sunken px-3 py-2 text-left ring-1 ring-surface-border transition-colors"
                    >
                      <UserAvatar
                        username={friend.username}
                        src={friend.avatar}
                        avatarCard={friend.avatarCard}
                        size={28}
                      />
                      <span className="min-w-0 flex-1 truncate text-sm text-ink-body">
                        {friend.username}
                      </span>
                      <span
                        aria-label={friend.online ? 'Online' : 'Offline'}
                        title={friend.online ? 'Online' : 'Offline'}
                        className={cn(
                          'h-2.5 w-2.5 shrink-0 rounded-full',
                          friend.online ? 'bg-emerald-400' : 'bg-slate-600',
                        )}
                      />
                      <span className="shrink-0 text-xs font-medium text-emerald-700 dark:text-emerald-300">
                        Trade →
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="rounded-lg bg-surface-sunken px-3 py-4 text-center text-xs text-slate-500 ring-1 ring-surface-border">
                Search for a player by username to send a trade offer.
              </p>
            )}
          </section>
        )}
      </div>
    </div>
  );
}

function SearchResults({
  results,
  onPick,
}: {
  results: PlayerSearchMatch[];
  onPick: (player: PlayerSearchMatch) => void;
}) {
  if (results.length === 0) {
    return (
      <p className="rounded-lg bg-surface-sunken px-3 py-4 text-center text-xs text-slate-500 ring-1 ring-surface-border">
        No players match that search.
      </p>
    );
  }
  return (
    <ul className="max-h-72 space-y-1.5 overflow-y-auto" aria-label="Matching players">
      {results.map((player) => (
        <li key={player.id}>
          <button
            type="button"
            onClick={() => onPick(player)}
            className="hover:bg-surface-raised/60 flex w-full items-center gap-2.5 rounded-lg bg-surface-sunken px-3 py-2 text-left ring-1 ring-surface-border transition-colors"
          >
            <UserAvatar
              username={player.username}
              src={player.avatar}
              avatarCard={player.avatarCard}
              size={28}
            />
            <span className="min-w-0 flex-1">
              <span className="block truncate text-sm font-medium text-ink-body">
                {player.username}
              </span>
              <span className="block text-xs tabular-nums text-slate-500">
                {player.cards} card{player.cards === 1 ? '' : 's'}
              </span>
            </span>
            <span className="shrink-0 text-xs font-medium text-emerald-700 dark:text-emerald-300">
              Trade →
            </span>
          </button>
        </li>
      ))}
    </ul>
  );
}
