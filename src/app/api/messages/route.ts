/**
 * app/api/messages/route.ts
 * ---------------------------------------------------------------------------
 * Direct messages between players.
 *
 * `GET /api/messages?with=<userId>[&before=ISO]` - the thread, oldest-first
 * (latest 50; `before` pages backwards). Reading marks the other side's
 * messages as read. `POST /api/messages` - `{ "receiverId", "content" }`
 * (1-1000 chars). Reading your own conversation is always allowed; the read
 * also says whether you can send (`canSend`, `closedReason`). Sending follows
 * `contactAllowed`: friends always, others unless the receiver limited
 * messages to friends in Settings. 403 when refused, 404 for unknown players.
 */

import { NextResponse } from 'next/server';

import { getCurrentUserId } from '@/lib/auth/session';
import { messageLimiter } from '@/lib/server/shared-rate-limit';
import { prisma } from '@/lib/prisma';
import { partyInviteIn } from '@/lib/chat-card';
import { DM_MAX_LENGTH, parseDmContent } from '@/lib/social';
import { withChatCards } from '@/lib/server/chat-cards';
import { pushMessage } from '@/lib/server/friend-push';
import { contactAllowed, contactWith } from '@/lib/server/social';
import { readBody } from '@/lib/server/read-body';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const MESSAGE_LIMIT = 50;

function fail(message: string, status: number) {
  return NextResponse.json({ error: message }, { status });
}

function badPartner(userId: string, otherId: string): string | null {
  if (!otherId) return 'with/receiverId is required.';
  return otherId === userId ? 'You cannot message yourself.' : null;
}

export async function GET(request: Request) {
  const userId = await getCurrentUserId();
  if (!userId) {
    return fail('You must be signed in to read messages.', 401);
  }

  const params = new URL(request.url).searchParams;
  const otherId = params.get('with')?.trim() ?? '';
  const beforeParam = params.get('before');
  let before: Date | undefined;
  if (beforeParam) {
    const stamp = new Date(beforeParam);
    if (Number.isNaN(stamp.getTime())) return fail('before must be an ISO timestamp.', 400);
    before = stamp;
  }

  const bad = badPartner(userId, otherId);
  if (bad) return fail(bad, 400);

  // An open chat asks for this every few seconds, so it reads each thing once.
  try {
    const contact = await contactWith(userId, otherId);
    const sendable = contact.message;
    if (!sendable.ok && sendable.status === 404) return fail(sendable.message, 404);
    const rows = await prisma.directMessage.findMany({
      where: {
        OR: [
          { senderId: userId, receiverId: otherId },
          { senderId: otherId, receiverId: userId },
        ],
        ...(before ? { createdAt: { lt: before } } : {}),
      },
      orderBy: { createdAt: 'desc' },
      take: MESSAGE_LIMIT,
    });

    // Reading the thread receipts the other side's messages: the ones shown here and older.
    // One that lands during this read stays unread until it is shown.
    const newest = rows[0];
    if (newest && rows.some((row) => row.senderId === otherId && row.readAt === null)) {
      await prisma.directMessage.updateMany({
        where: {
          senderId: otherId,
          receiverId: userId,
          readAt: null,
          createdAt: { lte: newest.createdAt },
        },
        data: { readAt: new Date() },
      });
    }

    return NextResponse.json({
      canSend: sendable.ok,
      canTrade: contact.trade,
      blocked: contact.blocked,
      closedReason: sendable.ok ? null : sendable.message,
      messages: await withChatCards(
        [...rows].reverse().map((row) => ({
          id: row.id,
          content: row.content,
          createdAt: row.createdAt.toISOString(),
          senderId: row.senderId,
          isMine: row.senderId === userId,
        })),
        new URL(request.url).host,
      ),
    });
  } catch (error) {
    console.error('[messages] read failed:', error);
    return fail('Could not load messages.', 500);
  }
}

export async function POST(request: Request) {
  const userId = await getCurrentUserId();
  if (!userId) {
    return fail('You must be signed in to send messages.', 401);
  }

  let body: Record<string, unknown>;
  try {
    body = (await readBody(request)) as Record<string, unknown>;
  } catch {
    return fail('Request body must be valid JSON.', 400);
  }

  const receiverId = typeof body.receiverId === 'string' ? body.receiverId.trim() : '';
  const parsed = parseDmContent(body);
  if (!parsed.ok) {
    return fail(
      parsed.reason === 'CONTENT_TOO_LONG'
        ? `Messages must be ${DM_MAX_LENGTH} characters or fewer.`
        : 'Message content is required.',
      400,
    );
  }

  const bad = badPartner(userId, receiverId);
  if (bad) return fail(bad, 400);
  const permitted = await contactAllowed(userId, receiverId, 'message');
  if (!permitted.ok) return fail(permitted.message, permitted.status);

  const pace = await messageLimiter.attempt(userId);
  if (!pace.allowed) return fail('You are sending messages too fast. Wait a moment.', 429);

  try {
    const message = await prisma.directMessage.create({
      data: { senderId: userId, receiverId, content: parsed.content },
      select: { id: true, content: true, createdAt: true, senderId: true },
    });
    const host = new URL(request.url).host;
    await pushMessage({
      id: message.id,
      senderId: userId,
      receiverId,
      partyCode: partyInviteIn(message.content, host)?.code,
    });
    const [shown] = await withChatCards(
      [
        {
          id: message.id,
          content: message.content,
          createdAt: message.createdAt.toISOString(),
          senderId: message.senderId,
          isMine: true,
        },
      ],
      host,
    );
    return NextResponse.json({ message: shown }, { status: 201 });
  } catch (error) {
    console.error('[messages] post failed:', error);
    return fail('Could not send the message.', 500);
  }
}
