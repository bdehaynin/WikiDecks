import { describe, expect, it } from 'vitest';

import { chatReadMs } from './chat-pace';

describe('chatReadMs', () => {
  const now = Date.parse('2026-12-31T12:00:00Z');
  const ago = (minutes: number) => new Date(now - minutes * 60_000).toISOString();

  it('is quick while people talk and slower as the chat goes quiet', () => {
    expect(chatReadMs(4_000, ago(0), now)).toBe(4_000);
    expect(chatReadMs(4_000, ago(2), now)).toBe(4_000);
    expect(chatReadMs(4_000, ago(5), now)).toBe(10_000);
    expect(chatReadMs(4_000, ago(60 * 24), now)).toBe(15_000);
  });

  it('is slow in a chat nobody has written in', () => {
    expect(chatReadMs(5_000, undefined, now)).toBe(15_000);
  });
});
