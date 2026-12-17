/**
 * app/api/battles/duel/create/route.ts
 * ---------------------------------------------------------------------------
 * `POST` - used to challenge a player to a 3v3 tactical duel. Retired with the old /duels page: battles now start
 * on /battle (see `lib/server/legacy-duels.ts`). Always answers 410 Gone.
 */

import { legacyDuelsRetired } from '@/lib/server/legacy-duels';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST() {
  return legacyDuelsRetired();
}
