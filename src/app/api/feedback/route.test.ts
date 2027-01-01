import { beforeEach, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ userId: vi.fn(), attempt: vi.fn(), save: vi.fn() }));
vi.mock('@/lib/auth/session', () => ({ getCurrentUserId: mocks.userId }));
vi.mock('@/lib/server/feedback', () => ({
  feedbackLimiter: { attempt: mocks.attempt },
  saveFeedback: mocks.save,
}));

import { POST } from './route';

const send = (body: unknown) =>
  POST(
    new Request('http://localhost/api/feedback', {
      method: 'POST',
      headers: { 'user-agent': 'Firefox/130 (Windows)' },
      body: JSON.stringify(body),
    }),
  );

beforeEach(() => {
  mocks.userId.mockReset().mockResolvedValue('u1');
  mocks.attempt.mockReset().mockResolvedValue({ allowed: true });
  mocks.save.mockReset();
});

it('keeps the words with the page and the device', async () => {
  const sent = await send({ message: 'Nice', page: '/pack', screen: [800, 600] });
  expect(sent.status).toBe(200);
  expect(mocks.save).toHaveBeenCalledExactlyOnceWith('u1', {
    message: 'Nice',
    page: '/pack',
    device: 'Firefox on Windows, 800 x 600',
  });
});

it('refuses visitors, empty words and floods', async () => {
  mocks.userId.mockResolvedValueOnce(null);
  expect((await send({ message: 'Nice' })).status).toBe(401);
  expect((await send({ message: ' ' })).status).toBe(400);
  mocks.attempt.mockResolvedValueOnce({ allowed: false });
  expect((await send({ message: 'Nice' })).status).toBe(429);
  expect(mocks.save).not.toHaveBeenCalled();
});
