/**
 * lib/time-zone.ts
 * ---------------------------------------------------------------------------
 * The player's time zone, as their browser names it, for sending reminders in
 * their own evening.
 */

/** Carries the browser's zone on the bell's read (see `lib/server/presence.ts`). */
export const TIME_ZONE_HEADER = 'x-time-zone';

/** "Asia/Tokyo", or null when the browser does not say. */
export function browserTimeZone(): string | null {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || null;
  } catch {
    return null;
  }
}

/** The zone when it is a real IANA name this server knows ("Asia/Tokyo"), else null. */
export function validTimeZone(value: unknown): string | null {
  if (typeof value !== 'string' || value.length === 0 || value.length > 64) return null;
  try {
    return new Intl.DateTimeFormat('en-US', { timeZone: value }).resolvedOptions().timeZone;
  } catch {
    return null;
  }
}

/** The hour of the day (0 to 23) at `now` in `timeZone`, or null for an unknown zone. */
export function localHour(now: Date, timeZone: string | null | undefined): number | null {
  if (!timeZone) return null;
  try {
    const hour = new Intl.DateTimeFormat('en-US', {
      timeZone,
      hour: 'numeric',
      hourCycle: 'h23',
    }).format(now);
    const value = Number(hour);
    return Number.isInteger(value) && value >= 0 && value < 24 ? value : null;
  } catch {
    return null;
  }
}
