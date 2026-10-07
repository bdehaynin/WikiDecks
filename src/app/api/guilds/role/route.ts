/**
 * app/api/guilds/role/route.ts
 * ---------------------------------------------------------------------------
 * `POST /api/guilds/role` — change a member's rank.
 *
 * Body: `{ "guildId": "...", "userId": "...", "role": "OFFICER" }`.
 *
 * Only the leader manages roles (`canManageRoles`). Promoting someone else to
 * LEADER transfers leadership: the old leader steps down to OFFICER in the
 * same transaction, so there is exactly one leader at every instant.
 * Self-changes are rejected outright — a leader who wants out uses leave
 * (which promotes a successor) or transfers first.
 */

import { NextResponse } from 'next/server';

import { getCurrentUserId } from '@/lib/auth/session';
import { prisma } from '@/lib/prisma';
import {
  canManageRoles,
  isGuildRole,
  LEADER_ROLE,
  OFFICER_ROLE,
  type GuildRole,
} from '@/lib/guilds';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function fail(message: string, status: number, extra?: Record<string, unknown>) {
  return NextResponse.json({ error: message, ...extra }, { status });
}

export async function POST(request: Request) {
  const userId = await getCurrentUserId();
  if (!userId) {
    return fail('You must be signed in to manage guild roles.', 401);
  }

  let body: { guildId?: unknown; userId?: unknown; role?: unknown };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return fail('Request body must be valid JSON.', 400);
  }

  const guildId = typeof body.guildId === 'string' ? body.guildId : '';
  const targetUserId = typeof body.userId === 'string' ? body.userId : '';
  if (!guildId || !targetUserId) return fail('guildId and userId are required.', 400);
  if (!isGuildRole(body.role)) {
    return fail('role must be one of LEADER, OFFICER, MEMBER.', 400, { field: 'role' });
  }
  // Narrowed by the guard above: from here on `role` is a GuildRole, and the
  // const binding (unlike the `body.role` property path) keeps the narrowing
  // visible to the compiler in every branch below.
  const role: GuildRole = body.role;
  if (targetUserId === userId) {
    return fail('You cannot change your own rank — transfer leadership or leave instead.', 400);
  }

  try {
    const result = await prisma.$transaction(async (tx) => {
      const actor = await tx.guildMember.findUnique({
        where: { userId },
        select: { guildId: true, role: true },
      });
      if (!actor || actor.guildId !== guildId) return { kind: 'forbidden' as const };
      if (!isGuildRole(actor.role) || !canManageRoles(actor.role)) {
        return { kind: 'forbidden' as const };
      }

      const target = await tx.guildMember.findUnique({
        where: { guildId_userId: { guildId, userId: targetUserId } },
        select: { role: true, user: { select: { username: true } } },
      });
      if (!target) return { kind: 'not_member' as const };
      if (target.role === role) return { kind: 'noop' as const, username: target.user.username };

      if (role === LEADER_ROLE) {
        // Leadership transfer: exactly one leader before and after.
        await tx.guildMember.update({
          where: { userId },
          data: { role: OFFICER_ROLE },
        });
        await tx.guildMember.update({
          where: { guildId_userId: { guildId, userId: targetUserId } },
          data: { role: LEADER_ROLE },
        });
        await tx.guild.update({ where: { id: guildId }, data: { leaderId: targetUserId } });
      } else {
        await tx.guildMember.update({
          where: { guildId_userId: { guildId, userId: targetUserId } },
          data: { role: role },
        });
      }

      return { kind: 'ok' as const, username: target.user.username };
    });

    switch (result.kind) {
      case 'forbidden':
        return fail('Only the guild leader manages roles.', 403, { code: 'FORBIDDEN' });
      case 'not_member':
        return fail('That player is not in this guild.', 404);
      case 'noop':
        return NextResponse.json({ username: result.username, role: role, changed: false });
      case 'ok':
        return NextResponse.json({ username: result.username, role: role, changed: true });
    }
  } catch (error) {
    console.error('[guilds/role] failed:', error);
    return fail('Could not change the role.', 500);
  }
}
