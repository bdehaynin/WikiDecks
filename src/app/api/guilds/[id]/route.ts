/**
 * app/api/guilds/[id]/route.ts
 * ---------------------------------------------------------------------------
 * `GET /api/guilds/[id]` — one guild in full: roster, scores, your rank.
 *
 * Public except for `myRole`, which is null when signed out or outside the
 * roster. Roster entries carry each member's collection score so the
 * dashboard can rank its own players without a second round trip.
 */

import { NextResponse } from 'next/server';

import { getCurrentUserId } from '@/lib/auth/session';
import { prisma } from '@/lib/prisma';
import { computePower } from '@/lib/scoring';
import { scoreCollection } from '@/lib/guilds';

export const runtime = 'nodejs';
/** Rosters shift on every join/leave: never cache. */
export const dynamic = 'force-dynamic';

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const userId = await getCurrentUserId();

  try {
    const guild = await prisma.guild.findUnique({
      where: { id },
      select: {
        id: true,
        name: true,
        description: true,
        iconUrl: true,
        leaderId: true,
        createdAt: true,
        leader: { select: { username: true } },
        members: {
          orderBy: { joinedAt: 'asc' },
          select: {
            role: true,
            joinedAt: true,
            user: {
              select: {
                id: true,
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
    if (!guild) {
      return NextResponse.json({ error: 'Guild not found.' }, { status: 404 });
    }

    const roster = guild.members.map((member) => ({
      userId: member.user.id,
      username: member.user.username,
      role: member.role,
      joinedAt: member.joinedAt.toISOString(),
      cardCount: member.user.collection.length,
      collectionScore: scoreCollection(
        member.user.collection.map((row) => ({
          power: computePower(row.card.atk, row.card.def, row.card.rarity),
        })),
      ),
    }));

    const myEntry = userId ? roster.find((entry) => entry.userId === userId) : undefined;

    return NextResponse.json({
      guild: {
        id: guild.id,
        name: guild.name,
        description: guild.description,
        iconUrl: guild.iconUrl,
        leaderUsername: guild.leader.username,
        createdAt: guild.createdAt.toISOString(),
        memberCount: roster.length,
        collectionScore: roster.reduce((sum, entry) => sum + entry.collectionScore, 0),
      },
      roster,
      myRole: myEntry?.role ?? null,
      isMember: myEntry !== undefined,
    });
  } catch (error) {
    console.error('[guilds/detail] failed:', error);
    return NextResponse.json({ error: 'Could not load the guild.' }, { status: 500 });
  }
}
