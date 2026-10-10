/**
 * app/api/messages/threads/route.ts
 * ---------------------------------------------------------------------------
 * `GET /api/messages/threads` - one entry per conversation partner: the
 * latest message preview, unread count, and who it is with.
 *
 * Grouped in JS from the caller's recent messages (see `groupConversations`
 * in `lib/social.ts`); usernames resolve in one batched query.
 */

import { NextResponse } from 'next/server';

import { getCurrentUserId } from '@/lib/auth/session';
import { prisma } from '@/lib/prisma';
import { groupConversations } from '@/lib/social';
import { avatarCardSelect, toAvatarCardView } from '@/lib/avatar';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const THREAD_SCAN_LIMIT = 200;

export async function GET() {
  const userId = await getCurrentUserId();
  if (!userId) {
    return NextResponse.json({ error: 'You must be signed in to see threads.' }, { status: 401 });
  }

  try {
    const recent = await prisma.directMessage.findMany({
      where: { OR: [{ senderId: userId }, { receiverId: userId }] },
      orderBy: { createdAt: 'desc' },
      take: THREAD_SCAN_LIMIT,
    });

    const threads = groupConversations(userId, recent);
    const others = await prisma.user.findMany({
      where: { id: { in: threads.map((thread) => thread.otherId) } },
      select: {
        id: true,
        username: true,
        avatar: true,
        avatarCardId: true,
        avatarFocalX: true,
        avatarFocalY: true,
        avatarCard: { select: avatarCardSelect },
      },
    });
    const byId = new Map(others.map((user) => [user.id, user]));

    return NextResponse.json({
      threads: threads.map((thread) => {
        const other = byId.get(thread.otherId);
        return {
          userId: thread.otherId,
          username: other?.username ?? '?',
          avatar: other?.avatar ?? null,
          avatarCard: other ? toAvatarCardView(other) : null,
          unread: thread.unread,
          lastMessage: {
            content: thread.lastMessage.content,
            createdAt:
              thread.lastMessage.createdAt instanceof Date
                ? thread.lastMessage.createdAt.toISOString()
                : new Date(thread.lastMessage.createdAt).toISOString(),
            isMine: thread.lastMessage.senderId === userId,
          },
        };
      }),
    });
  } catch (error) {
    console.error('[messages/threads] failed:', error);
    return NextResponse.json({ error: 'Could not load threads.' }, { status: 500 });
  }
}
