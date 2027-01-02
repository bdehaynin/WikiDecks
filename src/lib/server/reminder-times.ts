/**
 * lib/server/reminder-times.ts
 * ---------------------------------------------------------------------------
 * When the reminder job runs, and how a deadline reads on the player's own clock.
 */

import { localHour } from '@/lib/time-zone';

/**
 * The UTC hours the reminder cron runs at, one `vercel.json` entry each (a
 * Hobby cron runs once a day, somewhere within its hour). Each catches the
 * time zones whose evening it falls in: 01:00 the Americas, 10:00 East Asia
 * and Oceania, 14:00 South Asia and the Gulf, 17:00 and 20:00 Europe and
 * Africa. 20:00 stays the last, as it was before time zones were kept.
 */
export const REMINDER_RUN_UTC_HOURS = [1, 10, 14, 17, 20] as const;
/** Before this local hour it is night: the day's last run wakes no one up. */
export const DAY_FROM_LOCAL_HOUR = 9;

/**
 * When something ends, on the player's own clock: "9 AM on Friday". The day has its name, never
 * "tonight" or "in 13 hours": a reminder may be read long after it was sent.
 */
export function deadlineText(ends: Date, timeZone: string | null | undefined): string {
  const known = timeZone && localHour(ends, timeZone) !== null ? timeZone : null;
  const zone = known ?? 'UTC';
  const time = new Intl.DateTimeFormat('en-US', {
    timeZone: zone,
    hour: 'numeric',
    minute: '2-digit',
  }).format(ends);
  const midnight = time.startsWith('12:00') && localHour(ends, zone) === 0;
  // Midnight belongs to the evening before it.
  const day = new Intl.DateTimeFormat('en-US', { timeZone: zone, weekday: 'long' }).format(
    midnight ? ends.getTime() - 1 : ends,
  );
  return `${midnight ? 'midnight' : time.replace(':00', '')}${known ? '' : ' UTC'} on ${day}`;
}
