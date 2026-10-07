/**
 * app/api/guilds/messages/route.ts
 * ---------------------------------------------------------------------------
 * Guild chat: `GET` reads, `POST` writes. One channel per guild.
 *
 * Visibility equals membership — both handlers reject non-members with 403
 * *before* touching messages, so guild ids cannot be used to snoop other
 * guilds' chat. Reads are cursor-paginated (`before` ISO timestamp, newest
 * first, `limit` capped at 50) and returned oldest-first so the client can
 * append without re-sorting. There is no websocket: the UI polls every few
 * seconds, which is honest scale for this stage (see the module docblock in
 * the chat component).
 */

import { NextResponse } from 'next/server';

import { getCurrentUserId } from '@/lib/auth/session';
import { prisma } from '@/lib/prisma';
import { validateMessageContent } from '@/lib/guilds';

export const runtime = 'nodejs';
/** Chat is live data: never cache. */
export const dynamic = 'force-dynamic';

const DEFAULT_LIMIT = 30;
const MAX_LIMIT = 50;

function fail(message: string, status: number, extra?: Record<string, unknown>) {
  return NextResponse.json({ error: message, ...extra }, { status });
}

/** Null when the caller may not see this guild's chat. */
async function membershipRole(userId: string, guildId: string): Promise<{ role: string } | null> {
  if (!guildId) return null;
  return prisma.guildMember.findUnique({
    where: { guildId_userId: { guildId, userId } },
    select: { role: true },
  });
}

function toMessage(row: {
  id: string;
  content: string;
  createdAt: Date;
  author: { id: string; username: string };
}) {
  return {
    id: row.id,
    content: row.content,
    createdAt: row.createdAt.toISOString(),
    author: { id: row.author.id, username: row.author.username },
  };
}

export async function GET(request: Request) {
  const userId = await getCurrentUserId();
  if (!userId) {
    return fail('You must be signed in to read guild chat.', 401);
  }

  const { searchParams } = new URL(request.url);
  const guildId = searchParams.get('guildId') ?? '';
  const rawLimit = Number.parseInt(searchParams.get('limit') ?? '', 10);
  const limit = Math.min(
    Math.max(Number.isFinite(rawLimit) ? rawLimit : DEFAULT_LIMIT, 1),
    MAX_LIMIT,
  );
  const beforeRaw = searchParams.get('before');
  const before = beforeRaw ? new Date(beforeRaw) : new Date();
  if (Number.isNaN(before.getTime())) {
    return fail('before must be an ISO timestamp.', 400);
  }

  try {
    if (!(await membershipRole(userId, guildId))) {
      return fail('Only members can read this guild\u2019s chat.', 403, { code: 'FORBIDDEN' });
    }

    // Take one extra to know whether older history exists.
    const rows = await prisma.guildMessage.findMany({
      where: { guildId, createdAt: { lt: before } },
      orderBy: { createdAt: 'desc' },
      take: limit + 1,
      select: {
        id: true,
        content: true,
        createdAt: true,
        author: { select: { id: true, username: true } },
      },
    });

    const hasMore = rows.length > limit;
    const page = (hasMore ? rows.slice(0, limit) : rows).reverse();

    return NextResponse.json({
      messages: page.map(toMessage),
      hasMore,
      oldestCursor: page.length > 0 ? (page[0]?.createdAt.toISOString() ?? null) : null,
    });
  } catch (error) {
    console.error('[guilds/messages] read failed:', error);
    return fail('Could not load messages.', 500);
  }
}

export async function POST(request: Request) {
  const userId = await getCurrentUserId();
  if (!userId) {
    return fail('You must be signed in to send guild messages.', 401);
  }

  let body: { guildId?: unknown; content?: unknown };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return fail('Request body must be valid JSON.', 400);
  }

  const guildId = typeof body.guildId === 'string' ? body.guildId : '';
  if (!guildId) return fail('guildId is required.', 400);

  const validated = validateMessageContent(body.content);
  if (!validated.ok) return fail(validated.error, 400, { field: 'content' });

  try {
    if (!(await membershipRole(userId, guildId))) {
      return fail('Only members can post in this guild\u2019s chat.', 403, { code: 'FORBIDDEN' });
    }

    const row = await prisma.guildMessage.create({
      data: { guildId, authorId: userId, content: validated.content },
      select: {
        id: true,
        content: true,
        createdAt: true,
        author: { select: { id: true, username: true } },
      },
    });
    return NextResponse.json({ message: toMessage(row) }, { status: 201 });
  } catch (error) {
    console.error('[guilds/messages] write failed:', error);
    return fail('Could not send the message.', 500);
  }
}
