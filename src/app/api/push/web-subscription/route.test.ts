import { createECDH } from 'node:crypto';
import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';
import { getCurrentUserId } from '@/lib/auth/session';
import { prisma } from '@/lib/prisma';
import { GET, POST, DELETE } from './route';

vi.mock('@/lib/auth/session', () => ({ getCurrentUserId: vi.fn() }));
vi.mock('@/lib/prisma', () => ({
  prisma: {
    $queryRaw: vi.fn(),
    $transaction: vi.fn(),
    webPushSubscription: {
      findFirst: vi.fn(),
      findUnique: vi.fn(),
      count: vi.fn(),
      upsert: vi.fn(),
      deleteMany: vi.fn(),
    },
  },
}));
const endpoint = 'https://fcm.googleapis.com/push/example';
const request = (method: string, body: unknown) =>
  new Request('https://example.com/api/push/web-subscription', {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(getCurrentUserId).mockResolvedValue('u1');
  const pair = createECDH('prime256v1');
  pair.generateKeys();
  vi.stubEnv('WEB_PUSH_PUBLIC_KEY', pair.getPublicKey().toString('base64url'));
  vi.stubEnv('WEB_PUSH_PRIVATE_KEY', pair.getPrivateKey().toString('base64url'));
  vi.stubEnv('WEB_PUSH_SUBJECT', 'mailto:ops@example.com');
  vi.mocked(prisma.$transaction).mockImplementation((async (run: (tx: typeof prisma) => unknown) =>
    run(prisma)) as never);
  vi.mocked(prisma.webPushSubscription.findUnique).mockResolvedValue(null);
  vi.mocked(prisma.webPushSubscription.count).mockResolvedValue(0);
});
afterEach(() => vi.unstubAllEnvs());
describe('push subscription API', () => {
  it('requires a session and never returns private keys', async () => {
    const response = await GET();
    expect(JSON.stringify(await response.json())).not.toContain(process.env.WEB_PUSH_PRIVATE_KEY);
    vi.mocked(getCurrentUserId).mockResolvedValue(null);
    expect((await GET()).status).toBe(401);
    expect((await POST(request('POST', {}))).status).toBe(401);
  });
  it('accepts a browser endpoint and binds it to the authenticated account', async () => {
    const response = await POST(
      request('POST', {
        subscription: { endpoint, keys: { p256dh: 'A'.repeat(87), auth: 'A'.repeat(22) } },
      }),
    );
    expect(response.status).toBe(200);
    expect(prisma.webPushSubscription.upsert).toHaveBeenCalledWith(
      expect.objectContaining({ create: expect.objectContaining({ endpoint, userId: 'u1' }) }),
    );
  });
  it('refuses private-network and foreign endpoints before any write', async () => {
    for (const bad of [
      'http://127.0.0.1/push',
      'https://example.com/push',
      'https://fcm.googleapis.com.evil.test/push',
    ]) {
      expect(
        (
          await POST(
            request('POST', {
              subscription: {
                endpoint: bad,
                keys: { p256dh: 'A'.repeat(87), auth: 'A'.repeat(22) },
              },
            }),
          )
        ).status,
      ).toBe(400);
    }
    expect(prisma.webPushSubscription.upsert).not.toHaveBeenCalled();
  });
  it('only detaches the current account endpoint', async () => {
    expect((await DELETE(request('DELETE', { endpoint }))).status).toBe(200);
    expect(prisma.webPushSubscription.deleteMany).toHaveBeenCalledWith({
      where: { endpoint, userId: 'u1' },
    });
  });
});
