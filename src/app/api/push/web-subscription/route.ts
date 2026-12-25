import { NextResponse } from 'next/server';
import { z } from 'zod';
import { getCurrentUser, getCurrentUserId } from '@/lib/auth/session';
import { prisma } from '@/lib/prisma';
import { pushPublicKey, validPushEndpoint } from '@/lib/server/web-push';
import { readBody } from '@/lib/server/read-body';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
const endpoint = z.string().max(2048).refine(validPushEndpoint, 'Invalid browser push endpoint.');
const subscription = z.object({
  endpoint,
  keys: z.object({
    p256dh: z.string().regex(/^[A-Za-z0-9_-]{80,100}={0,2}$/),
    auth: z.string().regex(/^[A-Za-z0-9_-]{20,30}={0,2}$/),
  }),
});
const reply = (body: unknown, status = 200) =>
  NextResponse.json(body, { status, headers: { 'Cache-Control': 'private, no-store' } });

export async function GET() {
  if (!(await getCurrentUserId()))
    return reply({ error: 'Your session has expired. Sign in again.' }, 401);
  return reply({ publicKey: pushPublicKey() });
}

export async function POST(request: Request) {
  const user = await getCurrentUser();
  const userId = user?.id;
  if (!userId) return reply({ error: 'Your session has expired. Sign in again.' }, 401);
  try {
    const body = await readBody(request);
    if (body?.action === 'state') {
      const parsed = endpoint.parse(body.endpoint);
      const sub = await prisma.webPushSubscription.findFirst({
        where: { endpoint: parsed, userId },
        select: { id: true, userId: true },
      });
      return reply({ registered: !!sub });
    }
    if (!pushPublicKey()) return reply({ error: 'Push notifications are not configured.' }, 503);
    const parsed = subscription.parse(body?.subscription);
    await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT "id" FROM "users" WHERE "id" = ${userId} FOR UPDATE`;
      // A session that was signed out lives on for a few minutes. It must not leave behind a
      // subscription that never ends.
      const account = await tx.user.findUnique({
        where: { id: userId },
        select: { sessionsValidFrom: true },
      });
      if (!account || (account.sessionsValidFrom?.getTime() ?? 0) > (user.signedInAt ?? 0))
        throw new Error('SIGNED_OUT');
      const existing = await tx.webPushSubscription.findUnique({
        where: { endpoint: parsed.endpoint },
        select: { id: true, userId: true },
      });
      if (
        (!existing || existing.userId !== userId) &&
        (await tx.webPushSubscription.count({ where: { userId } })) >= 10
      )
        throw new Error('DEVICE_LIMIT');
      await tx.webPushSubscription.upsert({
        where: { endpoint: parsed.endpoint },
        create: { userId, endpoint: parsed.endpoint, ...parsed.keys },
        update: { userId, ...parsed.keys },
      });
    });
    return reply({ registered: true });
  } catch (error) {
    if (error instanceof z.ZodError || error instanceof SyntaxError)
      return reply({ error: 'Invalid notification subscription.' }, 400);
    if (error instanceof Error && error.message === 'SIGNED_OUT')
      return reply({ error: 'Your session has expired. Sign in again.' }, 401);
    return reply(
      {
        error:
          error instanceof Error && error.message === 'DEVICE_LIMIT'
            ? 'Maximum ten notification devices. Disable one before adding another.'
            : 'Could not save notification settings.',
      },
      409,
    );
  }
}

export async function DELETE(request: Request) {
  const userId = await getCurrentUserId();
  if (!userId) return reply({ error: 'Your session has expired. Sign in again.' }, 401);
  try {
    const body = z.object({ endpoint }).parse(await readBody(request));
    await prisma.webPushSubscription.deleteMany({ where: { userId, endpoint: body.endpoint } });
    return reply({ registered: false });
  } catch {
    return reply({ error: 'Could not disable notifications.' }, 400);
  }
}
