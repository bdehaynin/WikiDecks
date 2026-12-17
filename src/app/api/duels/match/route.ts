/**
 * app/api/duels/match/route.ts
 * ---------------------------------------------------------------------------
 * `POST` - used to open an instant 3v3 duel. Retired with the old /duels page: battles now start
 * on /battle (see `lib/server/legacy-duels.ts`). Always answers 410 Gone.
 */

import { legacyDuelsRetired } from '@/lib/server/legacy-duels';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST() {
  return legacyDuelsRetired();
}
