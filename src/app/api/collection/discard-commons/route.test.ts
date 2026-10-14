import { beforeEach, describe, expect, it, vi } from 'vitest';
vi.mock('@/lib/auth/session', () => ({ getCurrentUserId: vi.fn() }));
vi.mock('@/lib/server/discard-commons', () => ({
  previewCommonDiscard: vi.fn(),
  discardCommonCards: vi.fn(),
}));
import { getCurrentUserId } from '@/lib/auth/session';
import { discardCommonCards, previewCommonDiscard } from '@/lib/server/discard-commons';
import { GET, POST } from './route';
const post = (body: unknown) =>
  new Request('https://wiki-decks.com/api/collection/discard-commons', {
    method: 'POST',
    body: JSON.stringify(body),
  });
beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(getCurrentUserId).mockResolvedValue('player');
});
describe('discard commons route', () => {
  it('requires a session for quotes and mutations', async () => {
    vi.mocked(getCurrentUserId).mockResolvedValue(null);
    expect((await GET()).status).toBe(401);
    expect((await POST(post({}))).status).toBe(401);
    expect(discardCommonCards).not.toHaveBeenCalled();
  });
  it.each([
    null,
    {},
    { before: 'invalid', count: 2 },
    { before: '2999-01-01', count: 2 },
    { before: '2026-01-01', count: -1 },
    { before: '2026-01-01', count: 1.5 },
  ])('rejects invalid confirmations', async (body) => {
    expect((await POST(post(body))).status).toBe(400);
    expect(discardCommonCards).not.toHaveBeenCalled();
  });
  it('returns the authoritative quote', async () => {
    vi.mocked(previewCommonDiscard).mockResolvedValue({
      count: 2,
      coinsCredited: 2,
      before: '2026-01-01',
    });
    expect(await (await GET()).json()).toMatchObject({ count: 2, coinsCredited: 2 });
  });
  it('uses the session owner and returns the new balance', async () => {
    vi.mocked(discardCommonCards).mockResolvedValue({
      kind: 'ok',
      discarded: 2,
      coinsCredited: 2,
      coins: 12,
    });
    const response = await POST(post({ before: '2026-01-01', count: 2, userId: 'someone-else' }));
    expect(response.status).toBe(200);
    expect(discardCommonCards).toHaveBeenCalledWith('player', expect.any(Date), 2);
    expect(await response.json()).toMatchObject({ coins: 12 });
  });
  it('requires renewed confirmation if eligibility grows', async () => {
    vi.mocked(discardCommonCards).mockResolvedValue({ kind: 'changed' });
    expect((await POST(post({ before: '2026-01-01', count: 2 }))).status).toBe(409);
  });
});
