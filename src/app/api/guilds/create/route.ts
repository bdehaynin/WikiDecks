/**
 * app/api/guilds/create/route.ts
 * ---------------------------------------------------------------------------
 * `POST /api/guilds/create` — found a guild.
 *
 * Body: `{ "name": "...", "description"?: "...", "iconUrl"?: "..." }`.
 *
 * One guild per player (the `GuildMember.userId` unique constraint): founders
 * already in a guild get 409, not a second roster row. Guild + founder-LEADER
 * row are created in one transaction, so a crash cannot leave a leaderless
 * guild — leadership always exists from row one.
 */

import { NextResponse } from 'next/server';

import { getCurrentUserId } from '@/lib/auth/session';
import { prisma } from '@/lib/prisma';
import { LEADER_ROLE, validateGuildName } from '@/lib/guilds';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function fail(message: string, status: number, extra?: Record<string, unknown>) {
  return NextResponse.json({ error: message, ...extra }, { status });
}

export async function POST(request: Request) {
  const userId = await getCurrentUserId();
  if (!userId) {
    return fail('You must be signed in to found a guild.', 401);
  }

  let body: { name?: unknown; description?: unknown; iconUrl?: unknown };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return fail('Request body must be valid JSON.', 400);
  }

  const nameError = validateGuildName(body.name);
  if (nameError) return fail(nameError, 400, { field: 'name' });

  const description =
    typeof body.description === 'string' && body.description.trim().length > 0
      ? body.description.trim().slice(0, 280)
      : null;
  const iconUrl =
    typeof body.iconUrl === 'string' && body.iconUrl.trim().length > 0 ? body.iconUrl.trim() : null;

  try {
    const result = await prisma.$transaction(async (tx) => {
      const existing = await tx.guildMember.findUnique({
        where: { userId },
        select: { guildId: true },
      });
      if (existing) return { kind: 'already_member' as const };

      const taken = await tx.guild.findUnique({
        where: { name: (body.name as string).trim() },
        select: { id: true },
      });
      if (taken) return { kind: 'name_taken' as const };

      const guild = await tx.guild.create({
        data: {
          name: (body.name as string).trim(),
          description,
          iconUrl,
          leaderId: userId,
          members: { create: { userId, role: LEADER_ROLE } },
        },
        select: { id: true, name: true, description: true, iconUrl: true, createdAt: true },
      });
      return { kind: 'ok' as const, guild };
    });

    switch (result.kind) {
      case 'already_member':
        return fail('You are already in a guild. Leave it first to found a new one.', 409, {
          code: 'ALREADY_MEMBER',
        });
      case 'name_taken':
        return fail('That guild name is taken.', 409, { code: 'NAME_TAKEN', field: 'name' });
      case 'ok':
        return NextResponse.json(
          { guild: { ...result.guild, createdAt: result.guild.createdAt.toISOString() } },
          { status: 201 },
        );
    }
  } catch (error) {
    // Unique-constraint race on the name: two founders passed the check above
    // and one lost. Report it as a normal conflict rather than a 500.
    if (error instanceof Error && error.message.includes('Unique constraint')) {
      return fail('That guild name is taken.', 409, { code: 'NAME_TAKEN', field: 'name' });
    }
    console.error('[guilds/create] failed:', error);
    return fail('Could not create the guild.', 500);
  }
}
