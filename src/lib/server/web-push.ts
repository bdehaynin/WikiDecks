import { prisma } from '@/lib/prisma';
import { deliverPush } from '@/lib/server/push-transport';
import { createECDH } from 'node:crypto';

export function pushPublicKey(): string | null {
  try {
    if (
      !process.env.WEB_PUSH_PUBLIC_KEY ||
      !process.env.WEB_PUSH_PRIVATE_KEY ||
      !/^(mailto:.+@|https:\/\/)/.test(process.env.WEB_PUSH_SUBJECT ?? '')
    )
      return null;
    const pair = createECDH('prime256v1');
    pair.setPrivateKey(Buffer.from(process.env.WEB_PUSH_PRIVATE_KEY, 'base64url'));
    return pair.getPublicKey().equals(Buffer.from(process.env.WEB_PUSH_PUBLIC_KEY, 'base64url'))
      ? process.env.WEB_PUSH_PUBLIC_KEY
      : null;
  } catch {
    return null;
  }
}

/** The endpoint is later fetched by the server: allow only known browser push services. */
export function validPushEndpoint(endpoint: string): boolean {
  try {
    const url = new URL(endpoint);
    return (
      url.protocol === 'https:' &&
      !url.username &&
      !url.password &&
      !url.port &&
      (['fcm.googleapis.com', 'updates.push.services.mozilla.com', 'web.push.apple.com'].includes(
        url.hostname,
      ) ||
        url.hostname.endsWith('.notify.windows.com'))
    );
  } catch {
    return false;
  }
}

/** A phone that was off all night still hears about it. */
export const PUSH_KEEP_SECONDS = 24 * 60 * 60;

/** Sends to each of the player's devices; answers how many push services took it. */
export async function sendWebPush(
  userId: string,
  message: { title: string; body: string; url: string; tag: string },
  keepSeconds = PUSH_KEEP_SECONDS,
): Promise<number> {
  if (!pushPublicKey()) return 0;
  let accepted = 0;
  try {
    const subscriptions = await prisma.webPushSubscription.findMany({
      where: { userId },
      take: 10,
    });
    await Promise.all(
      subscriptions.map(async (sub) => {
        try {
          const status = await deliverPush(sub, JSON.stringify(message), keepSeconds);
          if (status >= 200 && status < 300) accepted += 1;
          if ([404, 410].includes(status)) {
            await prisma.webPushSubscription.deleteMany({ where: { id: sub.id, userId } });
          }
        } catch {
          // Push availability must never roll back a completed auction or battle.
        }
      }),
    );
  } catch {
    /* Billing/game actions remain successful when delivery is unavailable. */
  }
  return accepted;
}
