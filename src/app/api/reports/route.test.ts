import { beforeEach, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ userId: vi.fn(), attempt: vi.fn(), report: vi.fn() }));
vi.mock('@/lib/auth/session', () => ({ getCurrentUserId: mocks.userId }));
vi.mock('@/lib/server/reports', () => ({
  reportLimiter: { attempt: mocks.attempt },
  reportPlayer: mocks.report,
}));

import { POST } from './route';

const send = (body: unknown) =>
  POST(new Request('http://localhost/api/reports', { method: 'POST', body: JSON.stringify(body) }));
const report = { context: 'message', userId: 'u2', reason: 'insults', note: 'Rude' };

beforeEach(() => {
  mocks.userId.mockReset().mockResolvedValue('u1');
  mocks.attempt.mockReset().mockResolvedValue({ allowed: true });
  mocks.report.mockReset().mockResolvedValue('ok');
});

it('passes on who reports what', async () => {
  expect((await send(report)).status).toBe(200);
  expect(mocks.report).toHaveBeenCalledWith('u1', {
    target: { context: 'message', userId: 'u2' },
    reason: 'insults',
    note: 'Rude',
  });
});

it('refuses visitors, empty reports and floods', async () => {
  mocks.userId.mockResolvedValueOnce(null);
  expect((await send(report)).status).toBe(401);
  expect((await send({ context: 'message' })).status).toBe(400);
  mocks.attempt.mockResolvedValueOnce({ allowed: false });
  expect((await send(report)).status).toBe(429);
  expect(mocks.report).not.toHaveBeenCalled();
});

it('answers a second report like the first, and says when there is nothing to report', async () => {
  mocks.report.mockResolvedValueOnce('already');
  expect((await send(report)).status).toBe(200);
  mocks.report.mockResolvedValueOnce('self');
  expect((await send(report)).status).toBe(400);
  mocks.report.mockResolvedValueOnce('not_found');
  expect((await send(report)).status).toBe(404);
});
