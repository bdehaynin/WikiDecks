'use client';

import { useCallback, useState } from 'react';
import Link from 'next/link';
import { Swords } from 'lucide-react';

import { timeAgo } from '@/lib/friends-feed';
import type { RecentBattle } from '@/lib/recent-battles';
import { useVisiblePolling } from '@/lib/use-visible-polling';

function outcome(battle: RecentBattle): string {
  if (battle.reason === 'ko') return 'knocked out';
  if (battle.reason === 'forfeit') return 'won by forfeit against';
  if (battle.reason === 'timeout') return 'won on time against';
  return 'beat';
}

/**
 * The latest finished 1v1 battles of other players, so players see that
 * battles are being played. Public; refreshes while the page is visible.
 */
export function RecentBattlesPanel({ selfId = null }: { selfId?: string | null }) {
  const [battles, setBattles] = useState<RecentBattle[] | null>(null);
  const load = useCallback(async () => {
    try {
      const response = await fetch('/api/battles/recent', { cache: 'no-store' });
      if (!response.ok) return;
      const body = (await response.json()) as { battles: RecentBattle[] };
      setBattles(body.battles);
    } catch {
      // Keep the last list: the feed is a nice-to-have.
    }
  }, []);
  useVisiblePolling(load, 30_000);
  // The player's own battles are in the history above.
  const others = battles?.filter((b) => b.winner.id !== selfId && b.loser.id !== selfId);
  if (!others?.length) return null;
  const name = (player: { id: string; username: string }) => (
    <Link
      prefetch={false}
      href={`/profile?userId=${player.id}`}
      className="font-semibold text-ink hover:underline"
    >
      {player.username}
    </Link>
  );
  return (
    <section className="panel space-y-3 p-5" aria-labelledby="recent-battles">
      <h2 id="recent-battles" className="flex items-center gap-2 text-lg font-semibold text-ink">
        <Swords className="h-4 w-4 text-red-600 dark:text-red-300" aria-hidden />
        Other players’ battles
      </h2>
      <ul className="divide-y divide-surface-border">
        {others.map((b) => (
          <li key={b.id} className="flex flex-wrap items-baseline gap-x-2 gap-y-1 py-3 text-sm">
            <span className="min-w-0 flex-1 text-ink-secondary">
              {name(b.winner)} {outcome(b)} {name(b.loser)}
              {b.decisiveCard ? (
                <>
                  {' '}
                  with <span className="italic text-ink">{b.decisiveCard}</span>
                </>
              ) : null}
            </span>
            <span className="text-xs tabular-nums text-ink-muted">
              {b.winnerHpPercent}% HP left · <time dateTime={b.endedAt}>{timeAgo(b.endedAt)}</time>
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}
