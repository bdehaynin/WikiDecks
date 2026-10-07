/**
 * app/api/guilds/join/route.ts
 * ---------------------------------------------------------------------------
 * `POST /api/guilds/join` — take a seat. Body: `{ "guildId": "..." }`.
 *
 * One guild per player (the `GuildMember.userId` unique constraint): members
 * elsewhere get 409, not a second roster row. Check-then-insert runs in one
 * transaction, with the unique constraint as backstop against races.
 */

import { NextResponse } from 'next/server';

import { getCurrentUserId } from '@/lib/auth/session';
import { prisma } from '@/lib/prisma';
import { MEMBER_ROLE } from '@/lib/guilds';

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
    body = (await request.json()) as typeof body;
  } catch {
    return fail('Request body must be valid JSON.', 400);
  }
  const guildId = typeof body.guildId === 'string' ? body.guildId : '';
  if (!guildId) return fail('guildId is required.', 400);

  try {
    const result = await prisma.$transaction(async (tx) => {
      const existing = await tx.guildMember.findUnique({
        where: { userId },
        select: { guildId: true },
      });
      if (existing) return { kind: 'already_member' as const };

      const guild = await tx.guild.findUnique({
        where: { id: guildId },
        select: { id: true, name: true },
      });
      if (!guild) return { kind: 'not_found' as const };

      await tx.guildMember.create({
        data: { guildId, userId, role: MEMBER_ROLE },
      });
      const memberCount = await tx.guildMember.count({ where: { guildId } });
      return { kind: 'ok' as const, guild, memberCount };
    });

    switch (result.kind) {
      case 'already_member':
        return fail('You are already in a guild. Leave it first.', 409, {
          code: 'ALREADY_MEMBER',
        });
      case 'not_found':
        return fail('Guild not found.', 404);
      case 'ok':
        return NextResponse.json(
          { guild: result.guild, role: MEMBER_ROLE, memberCount: result.memberCount },
          { status: 201 },
        );
    }
  } catch (error) {
    if (error instanceof Error && error.message.includes('Unique constraint')) {
      return fail('You are already in a guild. Leave it first.', 409, {
        code: 'ALREADY_MEMBER',
      });
    }
    console.error('[guilds/join] failed:', error);
    return fail('Could not join the guild.', 500);
  }
}
