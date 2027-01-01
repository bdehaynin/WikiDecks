/** Opt-in: point SETTINGS_TEST_DATABASE_URL at an isolated disposable branch. */
import { randomUUID, createECDH } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { prisma } from '@/lib/prisma';
import { POST as rename } from '@/app/api/user/profile/update/route';
import { GET as settings, POST as saveSettings } from '@/app/api/user/settings/route';
import { POST as attach, DELETE as detach } from '@/app/api/push/web-subscription/route';

const caller = vi.hoisted(() => ({ id: '' }));
vi.mock('@/lib/auth/session', () => ({
  getCurrentUserId: async () => caller.id,
  getCurrentUser: async () => ({ id: caller.id, username: '' }),
}));
const request = (path: string, body: unknown, method = 'POST') =>
  new Request(`https://example.com${path}`, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });

describe.skipIf(!process.env.SETTINGS_TEST_DATABASE_URL)('settings with real PostgreSQL', () => {
  const prefix = `settings-test-${randomUUID().slice(0, 8)}`;
  let first = '';
  let second = '';
  beforeAll(async () => {
    process.env.DATABASE_URL = process.env.SETTINGS_TEST_DATABASE_URL;
    const a = await prisma.user.create({
      data: { username: `${prefix}-a`, email: `${prefix}-a@example.invalid` },
      select: { id: true },
    });
    const b = await prisma.user.create({
      data: { username: `${prefix}-b`, email: `${prefix}-b@example.invalid` },
      select: { id: true },
    });
    first = a.id;
    second = b.id;
    caller.id = first;
  });
  afterAll(async () => {
    vi.unstubAllEnvs();
    await prisma.$disconnect();
  });
  it('normalizes account words and persists them independently of the blur switch', async () => {
    const saved = await saveSettings(
      request('/api/user/settings', {
        blockedWords: ['Café, CAFÉ', '東京'],
        blurArtwork: false,
        soundEnabled: false,
      }),
    );
    expect(saved.status).toBe(200);
    expect(await saved.json()).toMatchObject({
      settings: { blockedWords: ['cafe', '東京'], blurArtwork: false, soundEnabled: false },
    });
    expect(await (await settings()).json()).toMatchObject({
      settings: { blockedWords: ['cafe', '東京'], blurArtwork: false, soundEnabled: false },
    });
    await saveSettings(request('/api/user/settings', { blurArtwork: true }));
    expect((await (await settings()).json()).settings.blockedWords).toEqual(['cafe', '東京']);
  });
  it('allows exactly one competing case-folded username and persists the seven-day cooldown', async () => {
    caller.id = first;
    const a = rename(request('/api/user/profile/update', { username: `Case${prefix.slice(-8)}` }));
    caller.id = second;
    const b = rename(request('/api/user/profile/update', { username: `case${prefix.slice(-8)}` }));
    const responses = await Promise.all([a, b]);
    expect(responses.map((r) => r.status).sort()).toEqual([200, 409]);
    caller.id = responses[0]!.status === 200 ? first : second;
    const cooldown = await rename(
      request('/api/user/profile/update', { username: `Other${prefix.slice(-8)}` }),
    );
    expect(cooldown.status).toBe(409);
    expect(await cooldown.json()).toMatchObject({ code: 'USERNAME_CHANGE_COOLDOWN' });
  });
  it('binds a device to its current account and cannot detach another account device', async () => {
    const vapid = createECDH('prime256v1');
    vapid.generateKeys();
    const device = createECDH('prime256v1');
    device.generateKeys();
    vi.stubEnv('WEB_PUSH_PUBLIC_KEY', vapid.getPublicKey().toString('base64url'));
    vi.stubEnv('WEB_PUSH_PRIVATE_KEY', vapid.getPrivateKey().toString('base64url'));
    vi.stubEnv('WEB_PUSH_SUBJECT', 'mailto:ops@example.com');
    const endpoint = `https://fcm.googleapis.com/push/${prefix}`;
    caller.id = first;
    const saved = await attach(
      request('/api/push/web-subscription', {
        subscription: {
          endpoint,
          keys: {
            p256dh: device.getPublicKey().toString('base64url'),
            auth: Buffer.alloc(16, 1).toString('base64url'),
          },
        },
      }),
    );
    expect(saved.status).toBe(200);
    caller.id = second;
    await detach(request('/api/push/web-subscription', { endpoint }, 'DELETE'));
    expect(await prisma.webPushSubscription.count({ where: { endpoint, userId: first } })).toBe(1);
    caller.id = first;
    await detach(request('/api/push/web-subscription', { endpoint }, 'DELETE'));
    expect(await prisma.webPushSubscription.count({ where: { endpoint } })).toBe(0);
  });
});
