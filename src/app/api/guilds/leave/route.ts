/**
 * app/api/guilds/leave/route.ts
 * ---------------------------------------------------------------------------
 * `POST /api/guilds/leave` - leave the caller's guild.
 *
 * No body: the one-guild-per-user rule means the caller has at most one
 * guild to leave. A departing leader hands command to the longest-standing
 * remaining member; the last member out deletes the guild.
 */

import { NextResponse } from 'next/server';

import { getCurrentUserId } from '@/lib/auth/session';
import { leaveGuild } from '@/lib/server/guilds';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST() {
  const userId = await getCurrentUserId();
  if (!userId) {
    return NextResponse.json({ error: 'You must be signed in to leave a guild.' }, { status: 401 });
  }

  try {
    const result = await leaveGuild(userId);
    if (result.kind === 'transfer_required')
      return NextResponse.json(
        { error: 'Transfer leadership before leaving the guild.' },
        { status: 409 },
      );
    if (result.kind === 'not_in_guild') {
      return NextResponse.json({ error: 'You are not in a guild.' }, { status: 404 });
    }
    return NextResponse.json({
      guildDeleted: result.guildDeleted,
      newLeaderId: result.newLeaderId,
    });
  } catch (error) {
    console.error('[guilds/leave] failed:', error);
    return NextResponse.json({ error: 'Could not leave the guild.' }, { status: 500 });
  }
}
