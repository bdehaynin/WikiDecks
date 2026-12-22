import { randomUUID } from 'node:crypto';
import { Prisma } from '@/generated/prisma/client';

/** Called inside the economy transaction. Unique source keys make retries harmless. */
export async function recordGuildActivity(
  tx: Prisma.TransactionClient,
  userId: string,
  sourceKey: string,
  kind: 'BATTLE' | 'AUCTION' | 'GIFT',
  points: number,
  at = new Date(),
) {
  if (points <= 0) return;
  await tx.$queryRaw(Prisma.sql`
    INSERT INTO guild_activities (id, "guildId", "userId", "sourceKey", kind, points, "createdAt")
    SELECT ${randomUUID()}, "guildId", "userId", ${sourceKey}, ${kind}, ${points}, ${at}
    FROM guild_members WHERE "userId" = ${userId}
      AND EXISTS (SELECT 1 FROM users WHERE id = ${userId} AND NOT "guildScoringDisabled")
    ON CONFLICT ("sourceKey") DO NOTHING RETURNING id
  `);
  // The weekly players board scores every player, guild or not. Same source
  // key as the guild row, so a retried transaction cannot score twice.
  await tx.$queryRaw(Prisma.sql`
    INSERT INTO player_activities (id, "userId", "sourceKey", kind, points, "createdAt")
    VALUES (${randomUUID()}, ${userId}, ${sourceKey}, ${kind}, ${points}, ${at})
    ON CONFLICT ("sourceKey") DO NOTHING RETURNING id
  `);
}

/**
 * A free or daily PRO pack opened: worth no points, but the weekly quests
 * count it. Called in the transaction that grants the cards.
 */
export async function recordPackOpening(tx: Prisma.TransactionClient, userId: string) {
  await tx.playerActivity.create({
    data: { userId, sourceKey: `pack:${randomUUID()}`, kind: 'PACK', points: 0 },
  });
}
