/**
 * app/api/guilds/join/route.ts
 * ---------------------------------------------------------------------------
 * `POST /api/guilds/join` - join a guild as MEMBER.
 *
 * Body: `{ "guildId": "…" }`. One guild per user (409 when already in one).
 * Joining earns GUILD_MEMBER; pushing the roster to five or more earns the
 * whole roster GUILD_VETERAN.
 */

import { NextResponse } from 'next/server';

import { getCurrentUserId } from '@/lib/auth/session';
import { joinGuild } from '@/lib/server/guilds';
import { readBody } from '@/lib/server/read-body';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function fail(message: string, status: number, extra?: Record<string, unknown>) {
  return NextResponse.json({ error: message, ...extra }, { status });
}

export async function POST(request: Request) {
  const userId = await getCurrentUserId();
  if (!userId) {
    return fail('You must be signed in to join a guild.', 401);
  }

  let body: { guildId?: unknown };
  try {
    body = (await readBody(request)) as { guildId?: unknown };
  } catch {
    return fail('Request body must be valid JSON.', 400);
  }

  const guildId = typeof body.guildId === 'string' ? body.guildId : '';
  if (!guildId) return fail('guildId is required.', 400);

  try {
    const result = await joinGuild(userId, guildId);
    switch (result.kind) {
      case 'already_in_guild':
        return fail('You are already in a guild. Leave it before joining another.', 409, {
          code: 'ALREADY_IN_GUILD',
        });
      case 'not_found':
        return fail('Guild not found.', 404);
      case 'full':
        return fail(`That guild is full (${result.maxMembers} members).`, 409, {
          code: 'GUILD_FULL',
        });
      case 'not_open':
        return fail('That guild is not open to direct joins.', 403, { code: 'NOT_OPEN' });
      case 'ok':
        return NextResponse.json(
          { guild: result.guild, memberCount: result.memberCount },
          { status: 201 },
        );
    }
  } catch (error) {
    console.error('[guilds/join] failed:', error);
    return fail('Could not join the guild.', 500);
  }
}
