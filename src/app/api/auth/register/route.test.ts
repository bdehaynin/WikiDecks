/**
 * app/api/auth/register/route.test.ts
 * ---------------------------------------------------------------------------
 * Route tests for credentials signup: bot-check gating, conflict handling,
 * and the day-one grant (zero wikicoins, 10/10 boosters).
 *
 * Turnstile is bypassed in tests (no secret outside production), the rate
 * limiter gets a fresh IP per case, and scrypt runs for real on the happy
 * path (~100 ms, worth it to prove the hash-then-create order).
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';

import { BOOSTER_CAP } from '@/lib/boosters';
import { prisma } from '@/lib/prisma';
import { POST } from './route';

const sendVerificationEmail = vi.hoisted(() => vi.fn().mockResolvedValue({ sent: true }));
vi.mock('@/lib/server/account-emails', () => ({ sendVerificationEmail }));

const claimGuestPack = vi.hoisted(() => vi.fn().mockResolvedValue(0));
vi.mock('@/lib/server/guest-pack-claim', () => ({ claimGuestPack }));

vi.mock('@/lib/prisma', () => ({
  prisma: {
    user: { findFirst: vi.fn(), create: vi.fn() },
    $queryRaw: vi.fn().mockResolvedValue([{ hits: 0, oldest: null }]),
    $executeRaw: vi.fn(),
  },
}));

const mockedFind = vi.mocked(prisma.user.findFirst);
const mockedCreate = vi.mocked(prisma.user.create);

let ipCounter = 0;

function post(body: unknown): Request {
  ipCounter += 1;
  return new Request('http://localhost/api/auth/register', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-forwarded-for': `198.51.100.${ipCounter}`,
    },
    body: JSON.stringify(body),
  });
}

function signupBody(overrides: Record<string, unknown> = {}) {
  return {
    email: 'ada@example.com',
    username: 'AdaLovelace',
    password: 'correct-horse-battery-staple-9',
    turnstileToken: 'test-token',
    ...overrides,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  mockedFind.mockResolvedValue(null);
});

describe('POST /api/auth/register', () => {
  it('keeps where the player came from, and never a made-up label', async () => {
    mockedCreate.mockResolvedValue({ id: 'u-1', username: 'AdaLovelace', coins: 0 } as never);
    await POST(post(signupBody({ source: 'link:rarran' })));
    await POST(post(signupBody({ source: '<b>me</b>' })));
    await POST(post(signupBody()));
    expect(mockedCreate.mock.calls.map(([call]) => call.data.signupSource)).toEqual([
      'link:rarran',
      'direct',
      'direct',
    ]);
  });

  it('turns on reminder emails only for a player who ticked the box', async () => {
    mockedCreate.mockResolvedValue({ id: 'u-1', username: 'AdaLovelace', coins: 0 } as never);
    await POST(post(signupBody({ packReminders: true })));
    await POST(post(signupBody({ packReminders: 'yes' })));
    await POST(post(signupBody()));
    expect(mockedCreate.mock.calls.map(([call]) => call.data.emailFreePack)).toEqual([
      true,
      false,
      false,
    ]);
  });

  it('requires bot verification before any database work', async () => {
    const res = await POST(post({ ...signupBody(), turnstileToken: '' }));
    expect(res.status).toBe(400);
    expect(mockedFind).not.toHaveBeenCalled();
    expect(mockedCreate).not.toHaveBeenCalled();
  });

  it('starts new accounts broke with a full 10/10 stockpile', async () => {
    mockedCreate.mockResolvedValue({
      id: 'u-1',
      username: 'AdaLovelace',
      email: 'ada@example.com',
      coins: 0,
    } as never);
    const res = await POST(post(signupBody()));
    expect(res.status).toBe(201);
    expect(mockedCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ coins: 0, freeBoosters: BOOSTER_CAP }),
      }),
    );
    expect(BOOSTER_CAP).toBe(10);
    expect(sendVerificationEmail).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'u-1', email: 'ada@example.com' }),
      expect.any(String),
    );
  });

  it('hands over the pack opened before signing up', async () => {
    mockedCreate.mockResolvedValue({
      id: 'u-5',
      username: 'AdaLovelace',
      email: 'ada@example.com',
      coins: 0,
    } as never);
    const token = 'e'.repeat(43);
    const request = post(signupBody());
    request.headers.set('cookie', `theme=dark; wd_guest_pack=${token}`);
    expect((await POST(request)).status).toBe(201);
    expect(claimGuestPack).toHaveBeenCalledWith('u-5', token);

    await POST(post(signupBody()));
    expect(claimGuestPack).toHaveBeenLastCalledWith('u-5', null);
  });

  it('still creates the account when the confirmation email fails', async () => {
    sendVerificationEmail.mockRejectedValueOnce(new Error('provider down'));
    mockedCreate.mockResolvedValue({
      id: 'u-2',
      username: 'Grace',
      email: 'grace@example.com',
      coins: 0,
    } as never);
    const res = await POST(post(signupBody()));
    expect(res.status).toBe(201);
  });

  it('refuses reserved staff names before any database work', async () => {
    const res = await POST(post({ ...signupBody(), username: 'Admin' }));
    expect(res.status).toBe(400);
    expect(mockedFind).not.toHaveBeenCalled();
    expect(mockedCreate).not.toHaveBeenCalled();
  });

  it('checks taken usernames without regard to case', async () => {
    mockedFind.mockResolvedValue(null as never);
    mockedCreate.mockResolvedValue({
      id: 'u-3',
      username: 'AdaLovelace',
      email: 'ada@example.com',
      coins: 0,
    } as never);
    await POST(post(signupBody()));
    expect(mockedFind).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          OR: [
            { email: 'ada@example.com' },
            { username: { equals: 'AdaLovelace', mode: 'insensitive' } },
          ],
        },
      }),
    );
  });

  it('reports a taken email as a conflict without creating', async () => {
    mockedFind.mockResolvedValue({ email: 'ada@example.com', username: 'Other' } as never);
    const res = await POST(post(signupBody()));
    expect(res.status).toBe(409);
    expect(mockedCreate).not.toHaveBeenCalled();
  });

  it('says which of the two was taken when someone else was a moment faster', async () => {
    mockedCreate.mockRejectedValue(new Error('Unique constraint failed on the fields'));
    mockedFind.mockResolvedValueOnce(null).mockResolvedValueOnce({ id: 'u-9' } as never);
    const email = await POST(post(signupBody()));
    expect(email.status).toBe(409);
    expect(await email.json()).toMatchObject({ field: 'email' });

    const name = await POST(post(signupBody()));
    expect(name.status).toBe(409);
    expect(await name.json()).toMatchObject({ field: 'username' });
  });
});
