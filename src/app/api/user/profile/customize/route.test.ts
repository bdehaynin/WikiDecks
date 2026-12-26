import { beforeEach, expect, it, vi } from 'vitest';

import { getCurrentUserId } from '@/lib/auth/session';
import { customizationOptions, saveCustomization } from '@/lib/server/profile-customization';
import { GET, POST } from './route';

vi.mock('@/lib/auth/session', () => ({ getCurrentUserId: vi.fn() }));
vi.mock('@/lib/server/profile-customization', () => ({
  customizationOptions: vi.fn(),
  saveCustomization: vi.fn(),
}));

const plain = { cover: null, title: null, badges: [], frame: null };
const post = (body: string) =>
  POST(new Request('http://localhost/api/user/profile/customize', { method: 'POST', body }));

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(getCurrentUserId).mockResolvedValue('u-1');
});

it('requires sign-in', async () => {
  vi.mocked(getCurrentUserId).mockResolvedValue(null);
  expect((await GET()).status).toBe(401);
  expect((await post(JSON.stringify(plain))).status).toBe(401);
  expect(saveCustomization).not.toHaveBeenCalled();
});

it('answers 400 to unreadable or invalid choices', async () => {
  expect((await post('null')).status).toBe(400);
  expect((await post('{}')).status).toBe(400);
  expect(saveCustomization).not.toHaveBeenCalled();
});

it('answers 403 to what the player has not earned or does not own', async () => {
  vi.mocked(saveCustomization).mockResolvedValueOnce('not_earned');
  expect((await post(JSON.stringify(plain))).status).toBe(403);
  vi.mocked(saveCustomization).mockResolvedValueOnce('cover_not_owned');
  expect((await post(JSON.stringify(plain))).status).toBe(403);
});

it('returns the options and saves for the signed-in player', async () => {
  const options = { titles: [], badges: [], worldFirsts: 0, frames: [] };
  vi.mocked(customizationOptions).mockResolvedValue(options);
  expect(await (await GET()).json()).toEqual(options);
  vi.mocked(saveCustomization).mockResolvedValue('ok');
  expect((await post(JSON.stringify(plain))).status).toBe(200);
  expect(saveCustomization).toHaveBeenCalledWith('u-1', plain);
});
