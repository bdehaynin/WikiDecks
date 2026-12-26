/**
 * lib/notifications.test.ts
 * ---------------------------------------------------------------------------
 * Unit tests for bell read tracking: watermark parsing, unread checks and
 * badge counts. Feed assembly is route-tested; this pins the device side.
 */

import { describe, expect, it } from 'vitest';

import {
  countUnread,
  isUnread,
  kindLabel,
  parseReadIds,
  parseWatermark,
  READ_IDS_CAP,
  readKey,
  withReadId,
} from './notifications';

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

describe('notices opened one by one', () => {
  const item = { id: 'sale:1', createdAt: '2026-12-26T10:00:00.000Z' };

  it('counts an opened notice as read, until it comes back with news', () => {
    const read = new Set([readKey(item)]);
    expect(isUnread(item, 0, read)).toBe(false);
    expect(isUnread({ ...item, createdAt: '2026-12-26T11:00:00.000Z' }, 0, read)).toBe(true);
    expect(countUnread([item, { id: 'sale:2', createdAt: item.createdAt }], 0, read)).toBe(1);
  });

  it('parses the stored list and keeps it capped', () => {
    expect(parseReadIds('not json')).toEqual(new Set());
    expect(parseReadIds('["a", 3, "b"]')).toEqual(new Set(['a', 'b']));
    const many = new Set(Array.from({ length: READ_IDS_CAP }, (_, i) => `n${i}`));
    const next = withReadId(many, 'last');
    expect(next).toHaveLength(READ_IDS_CAP);
    expect(next.at(-1)).toBe('last');
    expect(next[0]).toBe('n1');
  });

  it('gives each kind a readable heading', () => {
    expect(kindLabel('duel_challenge')).toBe('Challenge');
    expect(kindLabel('some_new_kind')).toBe('some new kind');
  });
});
