import { describe, expect, it } from 'vitest';

import {
  isSuspended,
  parseReport,
  REPORT_NOTE_MAX,
  suspensionCode,
  suspensionEnd,
  suspensionMessage,
} from './moderation';

describe('parseReport', () => {
  const report = { context: 'profile', userId: 'u1', reason: 'insults' };

  it('reads each thing that can be reported', () => {
    expect(parseReport(report)).toEqual({
      ok: true,
      input: { target: { context: 'profile', userId: 'u1' }, reason: 'insults', note: null },
    });
    for (const target of [
      { context: 'message', userId: 'u1' },
      { context: 'guild_message', messageId: 'm1' },
      { context: 'guild', guildId: 'g1' },
    ]) {
      expect(parseReport({ ...target, reason: 'hate' })).toMatchObject({
        ok: true,
        input: { target },
      });
    }
  });

  it('refuses what names nothing, or gives no known reason', () => {
    for (const body of [
      null,
      'x',
      {},
      { ...report, userId: '' },
      { ...report, userId: 'x'.repeat(65) },
      { ...report, context: 'auction' },
      { ...report, reason: 'boring' },
      { context: 'guild', userId: 'u1', reason: 'hate' },
    ]) {
      expect(parseReport(body).ok).toBe(false);
    }
  });

  it('asks for a few words with "Something else", and cleans the note', () => {
    expect(parseReport({ ...report, reason: 'other', note: ' \u200b ' }).ok).toBe(false);
    expect(parseReport({ ...report, reason: 'other', note: ' he spams ' })).toMatchObject({
      input: { note: 'he spams' },
    });
    expect(parseReport({ ...report, note: 'x'.repeat(REPORT_NOTE_MAX + 1) }).ok).toBe(false);
  });
});

describe('suspensions', () => {
  const now = new Date('2026-12-30T10:00:00Z');

  it('last a day, a week, or until lifted, and end by themselves', () => {
    expect(suspensionEnd('day', now)).toEqual(new Date('2026-12-31T10:00:00Z'));
    expect(suspensionEnd('week', now)).toEqual(new Date('2027-01-06T10:00:00Z'));
    expect(suspensionEnd('lifted', now)).toBeNull();
    expect(isSuspended({}, now)).toBe(false);
    expect(isSuspended({ suspendedAt: now, suspendedUntil: null }, now)).toBe(true);
    const until = new Date('2026-12-31T10:00:00Z');
    expect(isSuspended({ suspendedAt: now, suspendedUntil: until }, now)).toBe(true);
    expect(isSuspended({ suspendedAt: now, suspendedUntil: until }, until)).toBe(false);
  });

  it('tell the player why and until when', () => {
    const until = new Date('2026-12-31T10:00:00Z');
    expect(
      suspensionMessage(suspensionCode({ suspensionReason: 'insults', suspendedUntil: until })),
    ).toBe(
      'This account is suspended until December 31, 2026 at 10:00 AM UTC for insults or harassment.',
    );
    expect(suspensionMessage(suspensionCode({ suspensionReason: 'cheating' }))).toBe(
      'This account is suspended for cheating.',
    );
  });

  it('say nothing for any other error, or an address someone made up', () => {
    for (const code of [null, '', 'google', 'SUSPENDED', 'SUSPENDED.<b>x</b>.0']) {
      expect(suspensionMessage(code)).toBeNull();
    }
    expect(suspensionMessage('SUSPENDED.hate.99999999999999999')).toBe(
      'This account is suspended for hate or threats.',
    );
  });
});
