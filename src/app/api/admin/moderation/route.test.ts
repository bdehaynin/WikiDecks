import { beforeEach, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  moderator: vi.fn(),
  suspend: vi.fn(),
  lift: vi.fn(),
  dismiss: vi.fn(),
  remove: vi.fn(),
  feedback: vi.fn(),
}));
vi.mock('@/lib/server/moderators', () => ({ currentModerator: mocks.moderator }));
vi.mock('@/lib/server/reports', () => ({
  dismissReport: mocks.dismiss,
  removeReported: mocks.remove,
}));
vi.mock('@/lib/server/feedback', () => ({ closeFeedback: mocks.feedback }));
vi.mock('@/lib/server/suspensions', () => ({
  suspendPlayer: mocks.suspend,
  liftSuspension: mocks.lift,
}));

import { POST } from './route';

const send = async (body: unknown) =>
  (
    await POST(
      new Request('http://localhost/api/admin/moderation', {
        method: 'POST',
        body: JSON.stringify(body),
      }),
    )
  ).status;
const suspension = { action: 'suspend', userId: 'u2', length: 'week', reason: 'hate' };

beforeEach(() => {
  vi.clearAllMocks();
  mocks.moderator.mockResolvedValue({ id: 'boss', username: 'Boss' });
  mocks.suspend.mockResolvedValue('ok');
  mocks.lift.mockResolvedValue('ok');
  mocks.dismiss.mockResolvedValue(true);
  mocks.remove.mockResolvedValue('ok');
  mocks.feedback.mockResolvedValue(true);
});

it('does not exist for anyone but a moderator', async () => {
  mocks.moderator.mockResolvedValue(null);
  for (const body of [
    suspension,
    { action: 'lift', userId: 'u2' },
    { action: 'remove', reportId: 'r1' },
    { action: 'dismiss', reportId: 'r1' },
    { action: 'close_feedback', feedbackId: 'f1' },
  ]) {
    expect(await send(body)).toBe(404);
  }
  for (const act of [mocks.suspend, mocks.lift, mocks.remove, mocks.dismiss, mocks.feedback]) {
    expect(act).not.toHaveBeenCalled();
  }
});

it('suspends for a known length and reason only', async () => {
  expect(await send(suspension)).toBe(200);
  expect(mocks.suspend).toHaveBeenCalledExactlyOnceWith({
    userId: 'u2',
    moderatorId: 'boss',
    length: 'week',
    reason: 'hate',
  });
  expect(await send({ ...suspension, length: 'century' })).toBe(400);
  expect(await send({ ...suspension, reason: 'mood' })).toBe(400);
  expect(await send({ ...suspension, userId: 3 })).toBe(400);
  mocks.suspend.mockResolvedValue('protected');
  expect(await send(suspension)).toBe(409);
});

it('lifts, removes and dismisses, and says when there is nothing left to do', async () => {
  expect(await send({ action: 'lift', userId: 'u2' })).toBe(200);
  expect(await send({ action: 'remove', reportId: 'r1' })).toBe(200);
  expect(await send({ action: 'dismiss', reportId: 'r1' })).toBe(200);
  mocks.lift.mockResolvedValue('not_suspended');
  mocks.remove.mockResolvedValue('nothing_to_remove');
  mocks.dismiss.mockResolvedValue(false);
  expect(await send({ action: 'lift', userId: 'u2' })).toBe(409);
  expect(await send({ action: 'remove', reportId: 'r1' })).toBe(409);
  expect(await send({ action: 'dismiss', reportId: 'r1' })).toBe(409);
  expect(await send({ action: 'explode' })).toBe(400);
});

it('marks feedback as done, once', async () => {
  expect(await send({ action: 'close_feedback', feedbackId: 'f1' })).toBe(200);
  expect(mocks.feedback).toHaveBeenCalledExactlyOnceWith('f1');
  mocks.feedback.mockResolvedValue(false);
  expect(await send({ action: 'close_feedback', feedbackId: 'f1' })).toBe(409);
});
