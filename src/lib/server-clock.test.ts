import { afterEach, expect, it, vi } from 'vitest';

import { noteServerDate, serverNow } from './server-clock';

afterEach(() => vi.useRealTimers());

it('corrects a device whose clock is wrong, and ignores the journey of an answer', () => {
  vi.useFakeTimers({ now: Date.parse('2026-12-23T12:10:00Z') });
  noteServerDate('Wed, 23 Dec 2026 12:00:00 GMT');
  expect(serverNow()).toBe(Date.parse('2026-12-23T12:00:00Z'));
  noteServerDate(null);
  noteServerDate('nonsense');
  expect(serverNow()).toBe(Date.parse('2026-12-23T12:00:00Z'));
  noteServerDate('Wed, 23 Dec 2026 12:09:57 GMT');
  expect(serverNow()).toBe(Date.now());
});

it('judges an answer that waited for the page by the moment it arrived', () => {
  vi.useFakeTimers({ now: Date.parse('2026-12-23T12:00:20Z') });
  noteServerDate('Wed, 23 Dec 2026 12:00:00 GMT', Date.parse('2026-12-23T12:00:01Z'));
  expect(serverNow()).toBe(Date.now());
});
