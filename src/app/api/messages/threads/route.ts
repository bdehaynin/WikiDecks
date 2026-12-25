/**
 * app/api/messages/threads/route.ts
 * ---------------------------------------------------------------------------
 * `GET /api/messages/threads` - one entry per conversation partner: the
 * latest message preview, unread count, and who it is with.
 *
 * Conversation partners and unread counts are aggregated in Postgres; latest
 * messages and usernames resolve in one bounded-by-conversation result/query.
 */

import { NextResponse } from 'next/server';

import { getCurrentUserId } from '@/lib/auth/session';
import { prisma } from '@/lib/prisma';
import { avatarCardSelect, toAvatarCardView } from '@/lib/avatar';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type ThreadSummary = {
  peerId: string;
  unread: number | bigint;
  content: string;
  createdAt: Date;
  senderId: string;
};

export async function GET() {
  const userId = await getCurrentUserId();
  if (!userId) {
    return NextResponse.json({ error: 'You must be signed in to see threads.' }, { status: 401 });
  }

  try {
    // Aggregate unread counts and identify conversation partners in Postgres,
    // then fetch only each partner's latest message. The old app-side grouping
    // scanned a fixed window of 200 messages, which could hide older partners
    // and undercount unread messages. This returns one row per conversation,
    // not one row per message.
    const threads = await prisma.$queryRaw<ThreadSummary[]>`
      WITH activity AS (
        SELECT "peerId", SUM("unreadCount")::int AS unread
        FROM (
          SELECT "receiverId" AS "peerId", 0 AS "unreadCount"
          FROM "direct_messages"
          WHERE "senderId" = ${userId}
          UNION ALL
          SELECT "senderId" AS "peerId",
            CASE WHEN "readAt" IS NULL THEN 1 ELSE 0 END AS "unreadCount"
          FROM "direct_messages"
          WHERE "receiverId" = ${userId}
        ) AS messages
        GROUP BY "peerId"
      )
      SELECT activity."peerId", activity.unread,
        LEFT(latest."content", 160) AS "content", latest."createdAt", latest."senderId"
      FROM activity
      CROSS JOIN LATERAL (
        SELECT message."content", message."createdAt", message."senderId"
        FROM "direct_messages" AS message
        WHERE (message."senderId" = ${userId} AND message."receiverId" = activity."peerId")
          OR (message."receiverId" = ${userId} AND message."senderId" = activity."peerId")
        ORDER BY message."createdAt" DESC, message."id" DESC
        LIMIT 1
      ) AS latest
      ORDER BY latest."createdAt" DESC, latest."senderId" DESC, activity."peerId" DESC
    `;
    const others = await prisma.user.findMany({
      where: { id: { in: threads.map((thread) => thread.peerId) } },
      select: {
        id: true,
        username: true,
        avatar: true,
        avatarCardId: true,
        avatarFocalX: true,
        avatarFocalY: true,
        avatarFrame: true,
        avatarCard: { select: avatarCardSelect },
      },
    });
    const byId = new Map(others.map((user) => [user.id, user]));

    return NextResponse.json({
      threads: threads.map((thread) => {
        const other = byId.get(thread.peerId);
        return {
          userId: thread.peerId,
          username: other?.username ?? '?',
          avatar: other?.avatar ?? null,
          avatarCard: other ? toAvatarCardView(other) : null,
          unread: Number(thread.unread),
          lastMessage: {
            content: thread.content,
            createdAt: thread.createdAt.toISOString(),
            isMine: thread.senderId === userId,
          },
        };
      }),
    });
  } catch (error) {
    console.error('[messages/threads] failed:', error);
    return NextResponse.json({ error: 'Could not load threads.' }, { status: 500 });
  }
}
