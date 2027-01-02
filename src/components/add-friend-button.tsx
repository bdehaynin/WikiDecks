'use client';

import { Check, UserPlus } from 'lucide-react';
import { cn } from '@/lib/cn';
import type { useBefriend } from '@/components/use-befriend';

/** Nothing beside a friend; a request already sent says so. */
export function AddFriendButton({
  player,
  friends,
  inList = false,
}: {
  player: { id: string; username: string };
  friends: ReturnType<typeof useBefriend>;
  /** One per row: only the icon on a phone. */
  inList?: boolean;
}) {
  const tie = friends.tieWith(player.id);
  if (tie === null || tie === 'friend') return null;
  const asked = tie === 'asked';
  const label = asked ? 'Request sent' : 'Add friend';
  return (
    <button
      type="button"
      className={cn('btn-ghost shrink-0', inList && 'text-sm max-sm:px-2.5')}
      disabled={asked || friends.sending !== null}
      aria-label={`${label}: ${player.username}`}
      onClick={() => void friends.add(player)}
    >
      {asked ? (
        <Check className="h-4 w-4" aria-hidden />
      ) : (
        <UserPlus className="h-4 w-4" aria-hidden />
      )}
      <span className={cn(inList && 'max-sm:hidden')}>{label}</span>
    </button>
  );
}
