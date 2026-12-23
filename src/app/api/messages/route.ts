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
import { DM_MAX_LENGTH, parseDmContent } from '@/lib/social';
import { blockBetween } from '@/lib/server/blocks';
import { contactAllowed } from '@/lib/server/social';
import { readBody } from '@/lib/server/read-body';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const MESSAGE_LIMIT = 50;

function fail(message: string, status: number) {
  return NextResponse.json({ error: message }, { status });
}

async function guard(
  userId: string,
  otherId: string,
): Promise<{ ok: true } | { ok: false; status: number; message: string }> {
  if (!otherId) return { ok: false, status: 400, message: 'with/receiverId is required.' };
  if (otherId === userId)
    return { ok: false, status: 400, message: 'You cannot message yourself.' };
  const other = await prisma.user.findUnique({ where: { id: otherId }, select: { id: true } });
  if (!other) return { ok: false, status: 404, message: 'Player not found.' };
  return { ok: true };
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

  const allowed = await guard(userId, otherId);
  if (!allowed.ok) return fail(allowed.message, allowed.status);

  try {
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

    // Reading the thread receipts the other side's messages.
    await prisma.directMessage.updateMany({
      where: { senderId: otherId, receiverId: userId, readAt: null },
      data: { readAt: new Date() },
    });

    const [sendable, block] = await Promise.all([
      contactAllowed(userId, otherId, 'message'),
      blockBetween(userId, otherId),
    ]);

    return NextResponse.json({
      canSend: sendable.ok,
      blocked: block === 'mine',
      closedReason: sendable.ok ? null : sendable.message,
      messages: [...rows].reverse().map((row) => ({
        id: row.id,
        content: row.content,
        createdAt: row.createdAt.toISOString(),
        senderId: row.senderId,
        isMine: row.senderId === userId,
      })),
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

  const allowed = await guard(userId, receiverId);
  if (!allowed.ok) return fail(allowed.message, allowed.status);
  const permitted = await contactAllowed(userId, receiverId, 'message');
  if (!permitted.ok) return fail(permitted.message, permitted.status);

  const pace = await messageLimiter.attempt(userId);
  if (!pace.allowed) return fail('You are sending messages too fast. Wait a moment.', 429);

  try {
    const message = await prisma.directMessage.create({
      data: { senderId: userId, receiverId, content: parsed.content },
      select: { id: true, content: true, createdAt: true, senderId: true },
    });
    return NextResponse.json(
      {
        message: {
          id: message.id,
          content: message.content,
          createdAt: message.createdAt.toISOString(),
          senderId: message.senderId,
          isMine: true,
        },
      },
      { status: 201 },
    );
  } catch (error) {
    console.error('[messages] post failed:', error);
    return fail('Could not send the message.', 500);
  }
}
