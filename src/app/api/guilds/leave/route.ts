/**
 * app/api/guilds/leave/route.ts
 * ---------------------------------------------------------------------------
 * `POST /api/guilds/leave` — give up your seat. No body.
 *
 * Leaving is safe by construction, in one transaction:
 *
 * - Ordinary member: the row is deleted. Nothing else changes.
 * - Leader with a remaining roster: the longest-standing member is promoted
 *   and `leaderId` follows in the same transaction — the guild is never
 *   leaderless, not even briefly.
 * - Last member out: the guild itself is deleted (members and messages
 *   cascade) rather than lingering as an empty shell.
 */

import { NextResponse } from 'next/server';

import { getCurrentUserId } from '@/lib/auth/session';
import { prisma } from '@/lib/prisma';
import { LEADER_ROLE } from '@/lib/guilds';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function fail(message: string, status: number, extra?: Record<string, unknown>) {
  return NextResponse.json({ error: message, ...extra }, { status });
}

export async function POST() {
  const userId = await getCurrentUserId();
  if (!userId) {
    return fail('You must be signed in to leave a guild.', 401);
  }

  try {
    const result = await prisma.$transaction(async (tx) => {
      const membership = await tx.guildMember.findUnique({
        where: { userId },
        select: { guildId: true, role: true },
      });
      if (!membership) return { kind: 'not_member' as const };

      const others = await tx.guildMember.findMany({
        where: { guildId: membership.guildId, userId: { not: userId } },
        orderBy: { joinedAt: 'asc' },
        take: 1,
        select: { userId: true, user: { select: { username: true } } },
      });

      if (others.length === 0) {
        await tx.guild.delete({ where: { id: membership.guildId } });
        return { kind: 'left' as const, guildDeleted: true, newLeader: null as null };
      }

      const successor = others[0];
      if (!successor) return { kind: 'not_member' as const };

      const wasLeader = membership.role === LEADER_ROLE;
      if (wasLeader) {
        await tx.guildMember.update({
          where: { guildId_userId: { guildId: membership.guildId, userId: successor.userId } },
          data: { role: LEADER_ROLE },
        });
        await tx.guild.update({
          where: { id: membership.guildId },
          data: { leaderId: successor.userId },
        });
      }

      await tx.guildMember.delete({ where: { userId } });
      return {
        kind: 'left' as const,
        guildDeleted: false,
        newLeader: wasLeader
          ? { userId: successor.userId, username: successor.user.username }
          : null,
      };
    });

    if (result.kind === 'not_member') {
      return fail('You are not in a guild.', 404, { code: 'NOT_MEMBER' });
    }
    return NextResponse.json(result);
  } catch (error) {
    console.error('[guilds/leave] failed:', error);
    return fail('Could not leave the guild.', 500);
  }
}
