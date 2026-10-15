import { expect, it, vi } from 'vitest';
import { GET } from './route';
import { POST as legacyFree } from '../free/route';
const draw = vi.hoisted(() => vi.fn());
vi.mock('@/lib/server/pack-opener', () => ({ openPack: draw }));
it('retires the anonymous demo without drawing or minting cards', async () => {
  expect((await GET()).status).toBe(410);
  expect(draw).not.toHaveBeenCalled();
});
it('retires the separate legacy free allowance in favor of stockpiled boosters', async () => {
  expect((await legacyFree()).status).toBe(410);
  expect(draw).not.toHaveBeenCalled();
});
