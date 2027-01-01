/** The unsubscribe link in every email: it must work signed out, and only for its own player. */
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
const { updateMany } = vi.hoisted(() => ({ updateMany: vi.fn() }));
vi.mock('@/lib/prisma', () => ({ prisma: { user: { updateMany } } }));

import { EMAIL_PREFERENCE_LIST } from '@/lib/email-preferences';
import { unsubscribeToken } from '@/lib/server/email-notices';
import { GET, POST } from './route';

const at = (query: Record<string, string>) =>
  `http://localhost/api/email/unsubscribe?${new URLSearchParams(query)}`;

/** What Gmail and Apple Mail send when someone taps their own "Unsubscribe". */
const oneClick = (query: Record<string, string>) =>
  POST(
    new Request(at(query), {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: 'List-Unsubscribe=One-Click',
    }),
  );

const fromPage = (body: unknown) =>
  POST(
    new Request(at({}), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }),
  );

let token: string;

beforeEach(() => {
  vi.stubEnv('NEXTAUTH_SECRET', 'test-secret');
  vi.clearAllMocks();
  updateMany.mockResolvedValue({ count: 1 });
  token = unsubscribeToken('player1')!;
});

describe('POST /api/email/unsubscribe', () => {
  it('turns off the one kind of email it came with, from the mail app', async () => {
    expect((await oneClick({ t: token, k: 'STREAK' })).status).toBe(200);
    expect(updateMany).toHaveBeenCalledExactlyOnceWith({
      where: { id: 'player1' },
      data: { emailStreak: false },
    });
  });

  it('turns off every kind from the page', async () => {
    const response = await fromPage({ t: token, k: 'ALL' });
    expect(await response.json()).toEqual({ ok: true, unsubscribed: EMAIL_PREFERENCE_LIST });
    expect(updateMany.mock.calls[0]![0].data).toEqual(
      Object.fromEntries(EMAIL_PREFERENCE_LIST.map((key) => [key, false])),
    );
  });

  it('does nothing with a link made for someone else or made up', async () => {
    const signature = token.slice('player1'.length);
    for (const t of ['', 'player1', `player2${signature}`, `${token}x`]) {
      expect((await oneClick({ t, k: 'ALL' })).status).toBe(400);
    }
    expect(updateMany).not.toHaveBeenCalled();
  });

  it('does not guess at a kind it does not know', async () => {
    expect((await oneClick({ t: token, k: 'coins' })).status).toBe(400);
    expect((await oneClick({ t: token })).status).toBe(400);
    expect(updateMany).not.toHaveBeenCalled();
  });

  it('says so when the account is gone or the save failed', async () => {
    updateMany.mockResolvedValueOnce({ count: 0 });
    expect((await oneClick({ t: token, k: 'ALL' })).status).toBe(404);
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {});
    updateMany.mockRejectedValueOnce(new Error('down'));
    expect((await oneClick({ t: token, k: 'ALL' })).status).toBe(500);
    quiet.mockRestore();
  });
});

describe('GET /api/email/unsubscribe', () => {
  it('changes nothing, because mail scanners open every link', () => {
    const response = GET(new Request(at({ t: token, k: 'SOLD', next: 'https://example.com' })));
    expect(response.status).toBe(303);
    const target = new URL(response.headers.get('location')!);
    expect(target.pathname).toBe('/unsubscribe');
    expect(target.searchParams.get('t')).toBe(token);
    expect([...target.searchParams.keys()]).toEqual(['t', 'k']);
    expect(updateMany).not.toHaveBeenCalled();
  });
});
