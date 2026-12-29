import { expect, it, vi } from 'vitest';

import { getShareCard } from '@/lib/server/cards';

import { GET } from './route';

vi.mock('@/lib/server/cards', () => ({ getShareCard: vi.fn() }));

const ask = () =>
  GET(new Request('http://localhost'), { params: Promise.resolve({ id: 'nepal' }) });

it('answers with the card, or 404 when it is gone', async () => {
  vi.mocked(getShareCard).mockResolvedValueOnce({ id: 'nepal' } as never);
  expect(await (await ask()).json()).toEqual({ card: { id: 'nepal' } });
  vi.mocked(getShareCard).mockResolvedValueOnce(null);
  expect((await ask()).status).toBe(404);
});
