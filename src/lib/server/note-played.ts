/**
 * lib/server/note-played.ts
 * ---------------------------------------------------------------------------
 * Notes that a new player really played: opened a pack, made a move in a
 * battle, bid, listed a card or traded. Opening the site is not enough.
 *
 * Only the first week after signing up counts, as three yes/no answers on the
 * account (see `returnToRecord`), so no history of when somebody plays is kept.
 */

import { prisma } from '@/lib/prisma';
import { afterResponse } from '@/lib/server/after-response';
import { returnToRecord } from '@/lib/server/visits';

/** Call it once the action has succeeded. Never slows it down, never fails it. */
export async function notePlayed(userId: string, now = new Date()): Promise<void> {
  await afterResponse('note-played', async () => {
    const player = await prisma.user.findUnique({
      where: { id: userId },
      select: {
        createdAt: true,
        timeZone: true,
        signupSource: true,
        cameBackDay1: true,
        cameBackDay7: true,
        cameBackWeek: true,
      },
    });
    const back = player ? returnToRecord(player, now) : null;
    if (back) await prisma.user.updateMany({ where: { id: userId }, data: back });
  });
}
