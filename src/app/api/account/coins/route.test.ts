import { beforeEach, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ userId: vi.fn(), history: vi.fn() }));
vi.mock('@/lib/auth/session', () => ({ getCurrentUserId: mocks.userId }));
vi.mock('@/lib/server/coin-history', () => ({ playerCoinHistory: mocks.history }));

import { GET } from './route';

const ask = (query = '') => GET(new Request(`http://localhost/api/account/coins${query}`));

beforeEach(() => {
  vi.clearAllMocks();
  mocks.userId.mockResolvedValue('me');
  mocks.history.mockResolvedValue({ lines: [], before: null });
});

it('answers only for the signed-in player', async () => {
  expect((await ask('?before=12&userId=someone')).status).toBe(200);
  expect(mocks.history).toHaveBeenCalledWith('me', 12n);
  mocks.userId.mockResolvedValue(null);
  expect((await ask()).status).toBe(401);
  expect(mocks.history).toHaveBeenCalledTimes(1);
});

it('starts from the newest', async () => {
  const response = await ask();
  expect(mocks.history).toHaveBeenCalledWith('me', null);
  expect(response.headers.get('cache-control')).toContain('no-store');
});

it.each(['abc', '-1', '1.5', '', '9'.repeat(19)])('refuses the page "%s"', async (before) => {
  expect((await ask(`?before=${before}`)).status).toBe(400);
  expect(mocks.history).not.toHaveBeenCalled();
});

it('says it could not load', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  mocks.history.mockRejectedValue(new Error('down'));
  expect((await ask()).status).toBe(500);
});
