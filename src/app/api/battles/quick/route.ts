/**
 * app/api/battles/quick/route.ts
 * ---------------------------------------------------------------------------
 * `POST /api/battles/quick` - start a battle at once against a player run by
 * the game (see `lib/server/bots.ts`). Uses one daily challenge, pays the
 * usual battle coins and never counts on the ladder.
 */

import { battleHttp } from '@/lib/server/wiki-battle-http';
import { startQuickMatch } from '@/lib/server/bots';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function POST() {
  return battleHttp((userId) => startQuickMatch(userId), 201);
}
