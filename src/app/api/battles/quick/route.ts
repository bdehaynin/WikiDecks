/**
 * app/api/battles/quick/route.ts
 * ---------------------------------------------------------------------------
 * `POST /api/battles/quick` - start a battle at once against a player run by
 * the game (see `lib/server/bots.ts`). Uses no daily challenge; the first
 * few each day pay the usual coins, later ones are practice. Never rated.
 */

import { battleHttp } from '@/lib/server/wiki-battle-http';
import { startQuickMatch } from '@/lib/server/bots';
import { notePlayed } from '@/lib/server/note-played';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
/** Room for the trivia of the bot's deck, which is written after the response. */
export const maxDuration = 300;

export async function POST() {
  return battleHttp(async (userId) => {
    const match = await startQuickMatch(userId);
    await notePlayed(userId);
    return match;
  }, 201);
}
