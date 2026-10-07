/**
 * app/api/guilds/route.ts
 * ---------------------------------------------------------------------------
 * `GET /api/guilds` — public guild directory.
 *
 * Query params: `q` (name search), `limit` (default 20, capped at 50).
 *
 * Each entry carries member count and aggregate collection score (summed card
 * power across every member's collection), so the directory doubles as a
 * guild leaderboard. Signed-in callers additionally get `isMember` and their
 * own `myGuildId` — display hints only, never authority.
 */

import { NextResponse } from 'next/server';

import { getCurrentUserId } from '@/lib/auth/session';
import { prisma } from '@/lib/prisma';
import { computePower } from '@/lib/scoring';
import { scoreCollection } from '@/lib/guilds';

export const runtime = 'nodejs';
/** Directory contents shift on every join/leave: never cache. */
export const dynamic = 'force-dynamic';

const DEFAULT_LIMIT = 20;
const MAX_LIMIT = 50;

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const q = (searchParams.get('q') ?? '').trim();
  const rawLimit = Number.parseInt(searchParams.get('limit') ?? '', 10);
  const limit = Math.min(
    Math.max(Number.isFinite(rawLimit) ? rawLimit : DEFAULT_LIMIT, 1),
    MAX_LIMIT,
  );

  // Session is optional here: the directory is public. getCurrentUserId
  // returns null (never throws) when signed out, which simply omits the
  // membership hints below.
  const userId = await getCurrentUserId();

  try {
    const guilds = await prisma.guild.findMany({
      where: q ? { name: { contains: q, mode: 'insensitive' } } : undefined,
      orderBy: { createdAt: 'desc' },
      take: limit,
      select: {
        id: true,
        name: true,
        description: true,
        iconUrl: true,
        leaderId: true,
        createdAt: true,
        leader: { select: { username: true } },
        members: {
          select: {
            user: {
              select: {
                username: true,
                collection: {
                  select: { card: { select: { atk: true, def: true, rarity: true } } },
                },
              },
            },
          },
        },
      },
    });

    const myMembership = userId
      ? await prisma.guildMember.findUnique({
          where: { userId },
          select: { guildId: true, role: true },
        })
      : null;

    return NextResponse.json({
      guilds: guilds.map((guild) => ({
        id: guild.id,
        name: guild.name,
        description: guild.description,
        iconUrl: guild.iconUrl,
        leaderUsername: guild.leader.username,
        createdAt: guild.createdAt.toISOString(),
        memberCount: guild.members.length,
        collectionScore: scoreCollection(
          guild.members.flatMap((member) =>
            member.user.collection.map((row) => ({
              power: computePower(row.card.atk, row.card.def, row.card.rarity),
            })),
          ),
        ),
        isMember: myMembership?.guildId === guild.id,
      })),
      myGuildId: myMembership?.guildId ?? null,
      myRole: myMembership?.role ?? null,
    });
  } catch (error) {
    console.error('[guilds] list failed:', error);
    return NextResponse.json({ error: 'Could not list guilds.' }, { status: 500 });
  }
}
