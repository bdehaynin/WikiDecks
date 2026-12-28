import 'server-only';

import { settleGuildWeek } from './guild-weekly';

/**
 * Pays the guild rewards of the week that just ended, once. The Monday job
 * calls this, and so does the daily one: a failed Monday run is caught up the
 * next day instead of losing the week.
 */
export async function settleWeeklyPayouts(now = Date.now()) {
  try {
    return { failed: false, result: await settleGuildWeek(now) };
  } catch (error) {
    console.error('[weekly-payouts] guilds failed:', error);
    return { failed: true, result: { error: 'Could not settle.' } };
  }
}
