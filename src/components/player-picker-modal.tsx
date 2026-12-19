'use client';

/**
 * components/player-picker-modal.tsx
 * ---------------------------------------------------------------------------
 * "Choose a friend" - trades only go to friends (the server refuses any
 * other receiver), so the picker lists friends and the box filters them.
 * A player with no friends yet gets a link to the Friends page instead.
 */

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { Loader2, Search, UserPlus, X } from 'lucide-react';

import { errorMessage, listFriends, type FriendView } from '@/lib/api-client';
import { cn } from '@/lib/cn';

import { useToast } from './toast-provider';
import { UserAvatar } from './user-avatar';

/** Friends load 50 at a time; this many pages covers any real friend list. */
const MAX_FRIEND_PAGES = 10;

export function PlayerPickerModal({
  onClose,
  onPick,
}: {
  onClose: () => void;
  onPick: (player: { id: string; username: string }) => void;
}) {
  const { notify } = useToast();
  const [friends, setFriends] = useState<FriendView[] | null>(null);
  const [query, setQuery] = useState('');

  useEffect(() => {
    let cancelled = false;
    async function loadAll() {
      const all: FriendView[] = [];
      let cursor: string | null = null;
      for (let page = 0; page < MAX_FRIEND_PAGES; page += 1) {
        const result = await listFriends(cursor ? { friends: cursor } : {});
        all.push(...result.friends);
        cursor = result.nextCursors.friends;
        if (!cursor) break;
      }
      return all;
    }
    void loadAll()
      .then((all) => {
        if (!cancelled) setFriends(all);
      })
      .catch((cause: unknown) => {
        if (!cancelled) {
          notify(errorMessage(cause, 'Could not load friends.'));
          setFriends([]);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [notify]);

  const shown = useMemo(() => {
    if (!friends) return [];
    const needle = query.trim().toLocaleLowerCase();
    if (!needle) return friends;
    return friends.filter((friend) => friend.username.toLocaleLowerCase().includes(needle));
  }, [friends, query]);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4"
      onClick={onClose}
      role="presentation"
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Choose a friend to trade with"
        className="panel max-h-[90vh] w-full max-w-md space-y-4 overflow-y-auto p-5"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="flex items-center justify-between">
          <h2 className="text-base font-semibold text-ink">Choose a friend</h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="rounded-lg p-1.5 text-ink-muted transition-colors hover:bg-surface-raised hover:text-ink-body"
          >
            <X className="h-4 w-4" aria-hidden />
          </button>
        </div>

        {friends === null ? (
          <div className="flex justify-center py-6">
            <Loader2 className="h-5 w-5 animate-spin text-slate-500" aria-hidden />
            <span className="sr-only">Loading friends</span>
          </div>
        ) : friends.length === 0 ? (
          <div className="flex flex-col items-center gap-3 rounded-lg bg-surface-sunken px-3 py-5 text-center ring-1 ring-surface-border">
            <p className="text-sm text-ink-body">You can trade with your friends.</p>
            <Link href="/friends" onClick={onClose} className="btn-primary">
              <UserPlus className="h-4 w-4" aria-hidden />
              Find friends
            </Link>
          </div>
        ) : (
          <>
            {friends.length > 5 ? (
              <div className="relative">
                <Search
                  className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-500"
                  aria-hidden
                />
                <input
                  type="search"
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                  placeholder="Search your friends…"
                  aria-label="Search your friends"
                  className="w-full rounded-lg border border-surface-border bg-surface-sunken py-2 pl-8 pr-3 text-sm text-ink-body placeholder:text-slate-600 focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500"
                />
              </div>
            ) : null}
            {shown.length > 0 ? (
              <ul className="max-h-80 space-y-1.5 overflow-y-auto" aria-label="Your friends">
                {shown.map((friend) => (
                  <li key={friend.friendshipId}>
                    <button
                      type="button"
                      onClick={() => onPick({ id: friend.userId, username: friend.username })}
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
                No friend matches that name.
              </p>
            )}
          </>
        )}
      </div>
    </div>
  );
}
