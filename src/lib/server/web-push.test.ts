import { createECDH } from 'node:crypto';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ deliverPush: vi.fn(), findMany: vi.fn(), deleteMany: vi.fn() }));
vi.mock('@/lib/server/push-transport', () => ({ deliverPush: mocks.deliverPush }));
vi.mock('@/lib/prisma', () => ({
  prisma: { webPushSubscription: { findMany: mocks.findMany, deleteMany: mocks.deleteMany } },
}));

import { sendWebPush } from './web-push';

const message = { title: 'Hello', body: 'A card sold', url: '/', tag: 't' };

beforeEach(() => {
  vi.clearAllMocks();
  const pair = createECDH('prime256v1');
  pair.generateKeys();
  vi.stubEnv('WEB_PUSH_PUBLIC_KEY', pair.getPublicKey().toString('base64url'));
  vi.stubEnv('WEB_PUSH_PRIVATE_KEY', pair.getPrivateKey().toString('base64url'));
  vi.stubEnv('WEB_PUSH_SUBJECT', 'https://wiki-decks.com');
  mocks.findMany.mockResolvedValue([{ id: 'phone' }, { id: 'old' }, { id: 'pc' }]);
});
afterEach(() => vi.unstubAllEnvs());

describe('sendWebPush', () => {
  it('counts the devices whose service took the message and forgets the ones that are gone', async () => {
    mocks.deliverPush
      .mockResolvedValueOnce(201)
      .mockResolvedValueOnce(410)
      .mockRejectedValueOnce(new Error('timeout'));
    expect(await sendWebPush('u', message)).toBe(1);
    expect(mocks.deleteMany).toHaveBeenCalledExactlyOnceWith({ where: { id: 'old', userId: 'u' } });
  });

  it('answers 0 when no device is left', async () => {
    mocks.deliverPush.mockResolvedValue(410);
    expect(await sendWebPush('u', message)).toBe(0);
  });
});
