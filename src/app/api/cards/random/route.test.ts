import { expect, it, vi } from 'vitest';

import { getRandomCard } from '@/lib/server/random-card';

import { GET } from './route';

vi.mock('@/lib/server/random-card', () => ({ getRandomCard: vi.fn() }));

it('answers with a card that no browser keeps, and says so when there is none', async () => {
  vi.mocked(getRandomCard).mockResolvedValueOnce({ id: 'nepal' } as never);
  const answer = await GET();
  expect(await answer.json()).toEqual({ card: { id: 'nepal' } });
  expect(answer.headers.get('Cache-Control')).toBe('no-store');
  vi.mocked(getRandomCard).mockResolvedValueOnce(null);
  expect((await GET()).status).toBe(404);
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.mocked(getRandomCard).mockRejectedValueOnce(new Error('down'));
  expect((await GET()).status).toBe(500);
});
