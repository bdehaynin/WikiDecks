import { randomUUID } from 'node:crypto';
import { Prisma } from '@/generated/prisma/client';
import { guildWeek } from '@/lib/guilds';

/** Starts the `sourceKey` of a pack opened before its player had an account. */
export const GUEST_PACK_KEY = 'pack:guest:';
/** Starts the `sourceKey` of a PRO pack, which holds more cards than a free one. */
export const PRO_PACK_KEY = 'pack:pro:';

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
  if (at < guildWeek().start) {
    // Closed so late that the prizes of its week are paid: count it now rather than never.
    const { key } = guildWeek(at.getTime());
    const paid = await tx.guildSeason.findFirst({
      where: { month: { in: [`week:${key}`, `players:week:${key}`] } },
      select: { id: true },
    });
    if (paid) at = new Date();
  }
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
 * and the guild chest count it. Called in the transaction that grants the cards. `source` marks the
 * pack a visitor opened before signing up, which the visit numbers already have.
 */
export async function recordPackOpening(
  tx: Prisma.TransactionClient,
  userId: string,
  source: 'account' | 'guest' | 'pro' = 'account',
) {
  const prefix = { account: 'pack:', guest: GUEST_PACK_KEY, pro: PRO_PACK_KEY }[source];
  await tx.playerActivity.create({
    data: { userId, sourceKey: `${prefix}${randomUUID()}`, kind: 'PACK', points: 0 },
  });
}
