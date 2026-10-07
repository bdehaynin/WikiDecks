/**
 * app/api/leaderboard/route.ts
 * ---------------------------------------------------------------------------
 * `GET /api/leaderboard` — public rankings.
 *
 * Four boards, one response (the UI renders them side by side, and one
 * round trip beats four):
 *
 *   - `byPower`: top collections by summed card power.
 *   - `byDuelsWon`: most `Duel` rows won (`winnerId`, draws excluded).
 *   - `byCards`: largest collections by copy count.
 *   - `guilds`: top guilds by aggregate member collection power.
 *
 * `limit` (default 20, capped at 50) applies per board. Everything is public
 * data — usernames, scores, guild names — so no session is required. The
 * queries are full-table scans with in-JS aggregation; correct and simple at
 * this scale, with materialized views as the documented upgrade path if the
 * tables ever outgrow it.
 */

import { NextResponse } from 'next/server';

import { prisma } from '@/lib/prisma';
import { computePower } from '@/lib/scoring';
import { LEADERBOARD_LIMIT_DEFAULT, LEADERBOARD_LIMIT_MAX, rankBoard } from '@/lib/guilds';

export const runtime = 'nodejs';
/** Boards shift on every game event: a short cache, not a long one. */
export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const rawLimit = Number.parseInt(searchParams.get('limit') ?? '', 10);
  const limit = Math.min(
    Math.max(Number.isFinite(rawLimit) ? rawLimit : LEADERBOARD_LIMIT_DEFAULT, 1),
    LEADERBOARD_LIMIT_MAX,
  );

  try {
    const [users, duelWins, cardCounts, guilds] = await Promise.all([
      prisma.user.findMany({
        select: {
          id: true,
          username: true,
          collection: { select: { card: { select: { atk: true, def: true, rarity: true } } } },
        },
      }),
      prisma.duel.groupBy({
        by: ['winnerId'],
        where: { status: 'COMPLETED', winnerId: { not: null } },
        _count: { winnerId: true },
      }),
      prisma.userCard.groupBy({
        by: ['userId'],
        _count: { userId: true },
      }),
      prisma.guild.findMany({
        select: {
          id: true,
          name: true,
          iconUrl: true,
          leader: { select: { username: true } },
          members: {
            select: {
              user: {
                select: {
                  collection: {
                    select: { card: { select: { atk: true, def: true, rarity: true } } },
                  },
                },
              },
            },
          },
        },
      }),
    ]);

    const powerOf = (
      rows: ReadonlyArray<{
        card: {
          atk: number;
          def: number;
          rarity: 'COMMON' | 'PC' | 'RARE' | 'SUPER_RARE' | 'ULTRA_RARE' | 'LEGENDARY';
        };
      }>,
    ) =>
      rows.reduce((sum, row) => sum + computePower(row.card.atk, row.card.def, row.card.rarity), 0);

    const winsByUser = new Map(
      duelWins.map((row) => [row.winnerId as string, row._count.winnerId]),
    );
    const cardsByUser = new Map(cardCounts.map((row) => [row.userId, row._count.userId]));

    const byPower = rankBoard(
      users.map((user) => ({
        id: user.id,
        username: user.username,
        score: powerOf(user.collection),
        cardCount: cardsByUser.get(user.id) ?? 0,
      })),
    ).slice(0, limit);

    const byDuelsWon = rankBoard(
      [...winsByUser.entries()].map(([userId, wins]) => {
        const user = users.find((candidate) => candidate.id === userId);
        return { id: userId, username: user?.username ?? 'Unknown player', score: wins };
      }),
    ).slice(0, limit);

    const byCards = rankBoard(
      [...cardsByUser.entries()].map(([userId, count]) => {
        const user = users.find((candidate) => candidate.id === userId);
        return { id: userId, username: user?.username ?? 'Unknown player', score: count };
      }),
    ).slice(0, limit);

    const guildBoard = rankBoard(
      guilds.map((guild) => ({
        id: guild.id,
        name: guild.name,
        iconUrl: guild.iconUrl,
        leaderUsername: guild.leader.username,
        memberCount: guild.members.length,
        score: guild.members.reduce((sum, member) => sum + powerOf(member.user.collection), 0),
      })),
    ).slice(0, limit);

    const withRank = <T>(entries: T[]) =>
      entries.map((entry, index) => ({ ...entry, rank: index + 1 }));

    return NextResponse.json({
      players: {
        byPower: withRank(byPower),
        byDuelsWon: withRank(byDuelsWon),
        byCards: withRank(byCards),
      },
      guilds: withRank(guildBoard),
    });
  } catch (error) {
    console.error('[leaderboard] failed:', error);
    return NextResponse.json({ error: 'Could not load the leaderboard.' }, { status: 500 });
  }
}
