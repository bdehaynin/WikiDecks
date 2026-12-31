import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { createLeadReader } from './article-leads';

const names = (from: number, to: number) =>
  Array.from({ length: to - from }, (_, i) => `T${from + i}`);
const send = vi.fn(async (titles: string[]) =>
  Object.fromEntries(titles.map((title) => [title, `Text of ${title}`])),
);

beforeEach(() => {
  vi.useFakeTimers();
  send.mockClear();
});
afterEach(() => {
  vi.useRealTimers();
});

it('brings the texts of the next cards of the list with the first ones on screen', async () => {
  const leads = createLeadReader(send);
  for (const title of names(0, 60)) leads.list(title);
  const shown = Promise.all(names(0, 5).map((title) => leads.read(title)));
  await vi.advanceTimersByTimeAsync(50);
  expect((await shown)[4]).toBe('Text of T4');
  expect(send.mock.calls).toEqual([[names(0, 20)]]);

  // The rows below are there already; the one after them starts the next read.
  expect(await leads.read('T19')).toBe('Text of T19');
  expect(send).toHaveBeenCalledTimes(1);
  void leads.read('T20');
  await vi.advanceTimersByTimeAsync(50);
  expect(send.mock.calls[1]).toEqual([names(20, 40)]);
});

it('splits more than 20 cards on screen at once', async () => {
  const leads = createLeadReader(send);
  const shown = Promise.all(names(0, 45).map((title) => leads.read(title)));
  await vi.advanceTimersByTimeAsync(50);
  expect(await shown).toHaveLength(45);
  expect(send.mock.calls.map(([titles]) => titles.length)).toEqual([20, 20, 5]);
});

it('leaves out cards that are gone, and asks again after a failure', async () => {
  const leads = createLeadReader(send);
  leads.list('A');
  leads.list('B')();
  send.mockRejectedValueOnce(new Error('offline'));
  const failed = expect(leads.read('A')).rejects.toThrow('offline');
  await vi.advanceTimersByTimeAsync(50);
  await failed;
  const again = leads.read('A');
  await vi.advanceTimersByTimeAsync(50);
  expect(await again).toBe('Text of A');
  expect(send.mock.calls).toEqual([[['A']], [['A']]]);
});
