import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { keepAnswer, lastAnswer } from './last-answer';

beforeEach(() => void vi.stubGlobal('window', {}));
afterEach(() => vi.unstubAllGlobals());

it('gives an answer back to the player it was for, and to nobody else', () => {
  keepAnswer('boosters', 'u-1', { boosters: 4 });
  expect(lastAnswer('boosters', 'u-1')).toEqual({ boosters: 4 });
  expect(lastAnswer('boosters', 'u-2')).toBeNull();
  expect(lastAnswer('boosters', undefined)).toBeNull();
  keepAnswer('steps', 'u-2', null);
  expect(lastAnswer('boosters', 'u-1')).toBeNull();
});

it('keeps nothing on the server, which many players share', () => {
  vi.unstubAllGlobals();
  keepAnswer('server', 'u-3', 1);
  expect(lastAnswer('server', 'u-3')).toBeNull();
});
