/**
 * app/api/guilds/messages/route.ts
 * ---------------------------------------------------------------------------
 * Guild chat, members-only in both directions.
 *
 * `GET /api/guilds/messages?guildId=…[&before=ISO]` - latest 50 messages,
 * oldest-first; `before` pages backwards through history.
 * `POST /api/guilds/messages` - `{ "guildId", "content" }`, trimmed to
 * 1-1000 chars. Posting earns GUILD_VOICE.
 *
 * Non-members get 403 on both: guild chat is never public. There is no
 * websocket - the dashboard polls every few seconds, which is plenty for a
 * low-traffic guild room and needs no extra infrastructure.
 */

import { NextResponse } from 'next/server';

import { getCurrentUserId } from '@/lib/auth/session';
import { withChatCards } from '@/lib/server/chat-cards';
import { getGuildMessages, postGuildMessage } from '@/lib/server/guilds';
import { parseMessageInput } from '@/lib/guilds';
import { readBody } from '@/lib/server/read-body';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function fail(message: string, status: number) {
  return NextResponse.json({ error: message }, { status });
}

function guildIdFrom(url: string, body?: { guildId?: unknown }): string {
  if (body && typeof body.guildId === 'string' && body.guildId) return body.guildId;
  return new URL(url).searchParams.get('guildId')?.trim() ?? '';
}

export async function GET(request: Request) {
  const userId = await getCurrentUserId();
  if (!userId) {
    return fail('You must be signed in.', 401);
  }

  const guildId = guildIdFrom(request.url);
  if (!guildId) return fail('guildId is required.', 400);

  const beforeParam = new URL(request.url).searchParams.get('before');
  let before: Date | undefined;
  if (beforeParam) {
    const stamp = new Date(beforeParam);
    if (Number.isNaN(stamp.getTime())) return fail('before must be an ISO timestamp.', 400);
    before = stamp;
  }

  try {
    const result = await getGuildMessages(userId, guildId, before);
    if (!result) {
      return fail('Only guild members can read the chat.', 403);
    }
    return NextResponse.json({
      messages: await withChatCards(result.messages, new URL(request.url).host),
    });
  } catch (error) {
    console.error('[guilds/messages] read failed:', error);
    return fail('Could not load messages.', 500);
  }
}

export async function POST(request: Request) {
  const userId = await getCurrentUserId();
  if (!userId) {
    return fail('You must be signed in to chat.', 401);
  }

  let body: Record<string, unknown>;
  try {
    body = (await readBody(request)) as Record<string, unknown>;
  } catch {
    return fail('Request body must be valid JSON.', 400);
  }

  const guildId = guildIdFrom(request.url, body);
  if (!guildId) return fail('guildId is required.', 400);

  const parsed = parseMessageInput(body);
  if (!parsed.ok) {
    return fail(
      parsed.reason === 'CONTENT_TOO_LONG'
        ? 'Messages must be 1000 characters or fewer.'
        : 'Message content is required.',
      400,
    );
  }

  try {
    const result = await postGuildMessage(userId, guildId, parsed.content);
    if (result.kind === 'not_in_guild') {
      return fail('Only guild members can post here.', 403);
    }
    if (result.kind === 'rate_limited') {
      return fail('You’re sending messages too fast. Wait a few seconds.', 429);
    }
    const [message] = await withChatCards([result.message], new URL(request.url).host);
    return NextResponse.json({ message }, { status: 201 });
  } catch (error) {
    console.error('[guilds/messages] post failed:', error);
    return fail('Could not send the message.', 500);
  }
}
