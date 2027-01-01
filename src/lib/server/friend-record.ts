/**
 * lib/server/friend-record.ts
 * ---------------------------------------------------------------------------
 * What two friends have done together, shown on each other's profile.
 *
 * Battles are counted on the same terms as the rest of the profile
 * (`battle-record.ts`): a forfeit before the first attack is nobody's win.
 */

import 'server-only';

import { prisma } from '@/lib/prisma';
import type { FriendRecord } from '@/lib/social';

export async function friendRecord(
  viewerId: string,
  friendId: string,
  since: Date,
): Promise<FriendRecord> {
  const [wins, [group], trades] = await Promise.all([
    prisma.$queryRaw<Array<{ winnerId: string; wins: number }>>`
      SELECT "scoredWinnerId" AS "winnerId", COUNT(*)::int AS "wins" FROM "wiki_battles"
      WHERE "scoredWinnerId" IS NOT NULL
        AND (("challengerId" = ${viewerId} AND "opponentId" = ${friendId})
          OR ("challengerId" = ${friendId} AND "opponentId" = ${viewerId}))
      GROUP BY 1
    `,
    prisma.$queryRaw<Array<{ games: number }>>`
      SELECT COUNT(*)::int AS "games" FROM "wiki_parties"
      WHERE "status" = 'finished' AND "memberIds" @> ARRAY[${viewerId}, ${friendId}]::text[]
    `,
    prisma.trade.count({
      where: {
        status: 'ACCEPTED',
        OR: [
          { senderId: viewerId, receiverId: friendId },
          { senderId: friendId, receiverId: viewerId },
        ],
      },
    }),
  ]);
  const won = (id: string) => wins.find((row) => row.winnerId === id)?.wins ?? 0;
  return {
    since: since.toISOString(),
    wins: won(viewerId),
    losses: won(friendId),
    groupBattles: group?.games ?? 0,
    trades,
  };
}
