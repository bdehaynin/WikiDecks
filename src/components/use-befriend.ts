'use client';

import { useCallback, useEffect, useState } from 'react';
import { useToast } from '@/components/toast-provider';
import { ApiError, listAllFriends, listFriends, sendFriendRequest } from '@/lib/api-client';

type Tie = 'friend' | 'asked';

/**
 * For a list of players, who can still be added as a friend. Read once, when
 * `active`; until then, or if it fails, nobody is offered.
 */
export function useBefriend(active: boolean) {
  const { notify } = useToast();
  const [ties, setTies] = useState<Record<string, Tie> | null>(null);
  const [sending, setSending] = useState<string | null>(null);
  useEffect(() => {
    if (!active) return;
    let stale = false;
    (async () => {
      const first = await listFriends();
      const friends = first.nextCursors?.friends ? await listAllFriends() : first.friends;
      if (stale) return;
      setTies({
        ...Object.fromEntries(first.outgoing.map((r) => [r.userId, 'asked' as const])),
        ...Object.fromEntries(friends.map((f) => [f.userId, 'friend' as const])),
      });
    })().catch(() => undefined);
    return () => {
      stale = true;
    };
  }, [active]);

  const add = useCallback(
    async (player: { id: string; username: string }) => {
      const settle = (tie: Tie) => setTies((known) => ({ ...known, [player.id]: tie }));
      setSending(player.id);
      try {
        const { status } = await sendFriendRequest(player.id);
        settle(status === 'ACCEPTED' ? 'friend' : 'asked');
        notify(
          status === 'ACCEPTED'
            ? `You and ${player.username} are now friends.`
            : `Friend request sent to ${player.username}.`,
          'success',
        );
      } catch (cause) {
        const code = cause instanceof ApiError ? cause.body?.code : undefined;
        if (code === 'ALREADY_FRIENDS') settle('friend');
        if (code === 'ALREADY_PENDING') settle('asked');
        notify(cause instanceof Error ? cause.message : 'Could not send the request.');
      } finally {
        setSending(null);
      }
    },
    [notify],
  );

  return {
    add,
    sending,
    /** `none` offers the button, null says nothing yet. */
    tieWith: (id: string): Tie | 'none' | null => (ties ? (ties[id] ?? 'none') : null),
  };
}
