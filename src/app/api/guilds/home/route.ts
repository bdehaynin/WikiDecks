import { NextResponse } from 'next/server';
import { getCurrentUserId } from '@/lib/auth/session';
import { guildHub, GuildActionError, manageGuild } from '@/lib/server/guild-hub';
import { inviteAlertLimiter } from '@/lib/server/shared-rate-limit';
import { sendWebPush } from '@/lib/server/web-push';
import { readBody } from '@/lib/server/read-body';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  const userId = await getCurrentUserId();
  if (!userId) return NextResponse.json({ error: 'Sign in to view guilds.' }, { status: 401 });
  try {
    return NextResponse.json(await guildHub(userId));
  } catch (error) {
    console.error('[guilds/home]', error);
    return NextResponse.json({ error: 'Could not load the guild.' }, { status: 500 });
  }
}

export async function POST(request: Request) {
  const userId = await getCurrentUserId();
  if (!userId)
    return NextResponse.json({ error: 'Sign in to manage your guild.' }, { status: 401 });
  let body;
  try {
    body = await readBody(request);
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw new Error();
  } catch {
    return NextResponse.json({ error: 'A JSON object is required.' }, { status: 400 });
  }
  try {
    const result = await manageGuild(userId, body);
    // The invite names its friend as `userId`, the same field manageGuild reads.
    if (
      body.action === 'invite' &&
      typeof body.userId === 'string' &&
      (await inviteAlertLimiter.attempt(`${userId}:${body.userId}`)).allowed
    )
      await sendWebPush(body.userId, {
        title: 'Guild invitation',
        body: 'A friend invited you to join their guild.',
        url: '/guilds',
        tag: `guild-invite:${userId}`,
      });
    return NextResponse.json(result);
  } catch (error) {
    if (error instanceof GuildActionError)
      return NextResponse.json({ error: error.message }, { status: error.status });
    if (typeof error === 'object' && error && 'code' in error && error.code === 'P2002')
      return NextResponse.json({ error: 'That guild name is taken.' }, { status: 409 });
    console.error('[guilds/manage]', error);
    return NextResponse.json({ error: 'Could not update the guild.' }, { status: 500 });
  }
}
