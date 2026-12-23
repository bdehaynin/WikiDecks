/**
 * `POST /api/guilds/chest/claim` - open one of this week's guild chests.
 *
 * Body: `{ "tier": 1 | 2 | 3 }`. The guild must have reached that chest this
 * week, and the player must have helped this week. Each chest pays once per
 * player and week.
 */

import { NextResponse } from 'next/server';

import { getCurrentUserId } from '@/lib/auth/session';
import { claimGuildChest, GuildChestError } from '@/lib/server/guild-chest';
import { readBody } from '@/lib/server/read-body';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(request: Request) {
  const userId = await getCurrentUserId();
  if (!userId)
    return NextResponse.json({ error: 'You must be signed in to open a chest.' }, { status: 401 });
  let tier: unknown;
  try {
    tier = ((await readBody(request)) as { tier?: unknown }).tier;
  } catch {
    return NextResponse.json({ error: 'Request body must be valid JSON.' }, { status: 400 });
  }
  if (typeof tier !== 'number' || !Number.isInteger(tier))
    return NextResponse.json({ error: 'tier is required.' }, { status: 400 });
  try {
    return NextResponse.json(await claimGuildChest(userId, tier));
  } catch (error) {
    if (error instanceof GuildChestError)
      return NextResponse.json({ error: error.message }, { status: error.status });
    console.error('[guilds/chest/claim] failed:', error);
    return NextResponse.json({ error: 'Could not open that chest.' }, { status: 500 });
  }
}
