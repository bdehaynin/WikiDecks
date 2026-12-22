'use client';

/**
 * components/player-picker-modal.tsx
 * ---------------------------------------------------------------------------
 * "Choose a friend" - trades only go to friends (the server refuses any
 * other receiver), so the picker lists friends and the box filters them.
 * Built for very long lists: the title and search stay in place while the
 * names scroll, and rows are drawn in batches as the player reaches them.
 * A player with no friends yet gets a link to the Friends page instead.
 */

import { useEffect, useMemo, useRef, useState, type UIEvent } from 'react';
import Link from 'next/link';
import { Loader2, Search, UserPlus, X } from 'lucide-react';

import { errorMessage, listFriends, type FriendView } from '@/lib/api-client';
import { cn } from '@/lib/cn';

import { useToast } from './toast-provider';
import { useDialogControls } from './use-dialog-controls';
import { UserAvatar } from './user-avatar';

/** Friends load 50 at a time; this many pages covers any real friend list. */
const MAX_FRIEND_PAGES = 40;

/** Rows (and their avatar images) drawn at first, and added per batch on scroll. */
const ROW_BATCH = 60;

/** Friends who are online first, then by name, so a long list can be scanned. */
function byPresenceThenName(a: FriendView, b: FriendView): number {
  if (a.online !== b.online) return a.online ? -1 : 1;
  return a.username.localeCompare(b.username, undefined, { sensitivity: 'base' });
}

export function PlayerPickerModal({
  onClose,
  onPick,
}: {
  onClose: () => void;
  onPick: (player: { id: string; username: string }) => void;
}) {
  const { notify } = useToast();
  const panel = useRef<HTMLDivElement>(null);
  useDialogControls(panel, onClose);
  const [friends, setFriends] = useState<FriendView[] | null>(null);
  const [query, setQuery] = useState('');
  const [rowLimit, setRowLimit] = useState(ROW_BATCH);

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
        if (!cancelled) setFriends(all.sort(byPresenceThenName));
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

  function drawMoreNearEnd(event: UIEvent<HTMLUListElement>) {
    const list = event.currentTarget;
    if (rowLimit < shown.length && list.scrollHeight - list.scrollTop - list.clientHeight < 400) {
      setRowLimit(rowLimit + ROW_BATCH);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4"
      onClick={onClose}
      role="presentation"
    >
      <div
        ref={panel}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-label="Choose a friend to trade with"
        className={cn(
          'panel flex max-h-[calc(100dvh-2rem)] w-full max-w-md flex-col gap-3 p-4 sm:p-5',
          // A list that needs scrolling keeps one height, so the window does
          // not jump while the player types a name.
          friends !== null && friends.length > 8 && 'h-[36rem]',
        )}
        onClick={(event) => event.stopPropagation()}
      >
        <div className="flex shrink-0 items-center justify-between">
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
            <Loader2 className="h-5 w-5 animate-spin text-ink-muted" aria-hidden />
            <span className="sr-only">Loading friends</span>
          </div>
        ) : friends.length === 0 ? (
          <div className="flex flex-col items-center gap-3 rounded-lg bg-surface-sunken px-3 py-5 text-center ring-1 ring-surface-border">
            <p className="text-sm text-ink-body">No friends yet.</p>
            <Link href="/friends" onClick={onClose} className="btn-primary">
              <UserPlus className="h-4 w-4" aria-hidden />
              Find friends
            </Link>
          </div>
        ) : (
          <>
            <div className="relative shrink-0">
              <Search
                className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-muted"
                aria-hidden
              />
              <input
                type="search"
                value={query}
                onChange={(event) => {
                  setQuery(event.target.value);
                  setRowLimit(ROW_BATCH);
                }}
                placeholder="Search your friends…"
                aria-label="Search your friends"
                // 16px on phones: iOS zooms the page into smaller fields.
                className="w-full rounded-lg border border-surface-border bg-surface-sunken py-2 pl-9 pr-3 text-base text-ink-body placeholder:text-ink-muted focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500 sm:text-sm"
              />
            </div>
            {shown.length > 0 ? (
              <ul
                // A new search starts from the top of its results.
                key={query}
                onScroll={drawMoreNearEnd}
                className="-mx-2 min-h-0 flex-1 overflow-y-auto overscroll-contain"
                aria-label="Your friends"
              >
                {shown.slice(0, rowLimit).map((friend) => (
                  <li key={friend.friendshipId}>
                    <button
                      type="button"
                      onClick={() => onPick({ id: friend.userId, username: friend.username })}
                      className="flex w-full items-center gap-3 rounded-lg px-2 py-2 text-left transition-colors hover:bg-surface-raised focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-blue-400"
                    >
                      <span className="relative shrink-0">
                        <UserAvatar
                          username={friend.username}
                          src={friend.avatar}
                          avatarCard={friend.avatarCard}
                          size={32}
                        />
                        {friend.online ? (
                          <span
                            role="img"
                            aria-label="Online"
                            title="Online"
                            className="absolute -bottom-0.5 -right-0.5 h-3 w-3 rounded-full border-2 border-surface-raised bg-emerald-400"
                          />
                        ) : null}
                      </span>
                      <span className="min-w-0 flex-1 truncate text-sm text-ink-body">
                        {friend.username}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="rounded-lg bg-surface-sunken px-3 py-4 text-center text-xs text-ink-muted ring-1 ring-surface-border">
                No friend matches that name.
              </p>
            )}
          </>
        )}
      </div>
    </div>
  );
}
