/**
 * lib/notifications.test.ts
 * ---------------------------------------------------------------------------
 * Unit tests for bell read tracking: watermark parsing, unread checks and
 * badge counts. Feed assembly is route-tested; this pins the device side.
 */

import { describe, expect, it } from 'vitest';

import { countUnread, isUnread, parseWatermark } from './notifications';

describe('parseWatermark', () => {
  it('parses ISO timestamps and degrades garbage to zero', () => {
    expect(parseWatermark('2026-10-08T12:00:00.000Z')).toBe(Date.UTC(2026, 9, 8, 12));
    expect(parseWatermark(null)).toBe(0);
    expect(parseWatermark('')).toBe(0);
    expect(parseWatermark('not-a-date')).toBe(0);
  });
});

describe('isUnread', () => {
  it('compares strictly against the watermark', () => {
    const mark = Date.UTC(2026, 9, 8, 12);
    expect(isUnread({ createdAt: '2026-10-08T12:00:01.000Z' }, mark)).toBe(true);
    expect(isUnread({ createdAt: '2026-10-08T12:00:00.000Z' }, mark)).toBe(false);
    expect(isUnread({ createdAt: 'garbage' }, mark)).toBe(false);
  });
});

describe('countUnread', () => {
  it('counts only newer items', () => {
    const items = [
      { createdAt: '2026-10-08T12:00:01.000Z' },
      { createdAt: '2026-10-08T11:59:59.000Z' },
      { createdAt: '2026-10-08T12:05:00.000Z' },
    ];
    expect(countUnread(items, Date.UTC(2026, 9, 8, 12))).toBe(2);
    expect(countUnread([], 0)).toBe(0);
  });
});
