/**
 * `POST /api/parties` - open a group battle's waiting room.
 *
 * Body, optional: `{ "again": "ABC234" }`, the finished game whose players want another. The
 * first of them opens the next waiting room, the others join it.
 */

import { battleHttp, partyCodeSchema } from '@/lib/server/wiki-battle-http';
import { createParty, playAgain } from '@/lib/server/wiki-battles';
import { notePlayed } from '@/lib/server/note-played';
import { readBody } from '@/lib/server/read-body';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
/** Room for the trivia of the cards drawn for the group, written after the response. */
export const maxDuration = 300;

export async function POST(request: Request) {
  return battleHttp(async (userId) => {
    const body = (await readBody(request).catch(() => null)) as { again?: unknown } | null;
    const party =
      body?.again === undefined
        ? await createParty(userId)
        : await playAgain(partyCodeSchema.parse(body.again), userId);
    await notePlayed(userId);
    return party;
  }, 201);
}
