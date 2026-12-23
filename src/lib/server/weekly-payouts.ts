import 'server-only';

import { settleContestWeek } from './contests';
import { settleGuildWeek } from './guild-weekly';
import { settlePlayerWeek } from './player-weekly';

const STEPS = {
  guilds: settleGuildWeek,
  players: settlePlayerWeek,
  contest: settleContestWeek,
} as const;

/**
 * Pays the guild, player and contest prizes of the week that just ended. Each
 * step pays a week once and runs on its own, so one failure leaves the other
 * two paid. The Monday job calls this, and so does the daily one: a failed
 * Monday run is caught up the next day instead of losing the week.
 */
export async function settleWeeklyPayouts(now = Date.now()) {
  const results: Record<string, unknown> = {};
  let failed = false;
  for (const [name, settle] of Object.entries(STEPS)) {
    try {
      results[name] = await settle(now);
    } catch (error) {
      failed = true;
      console.error(`[weekly-payouts] ${name} failed:`, error);
      results[name] = { error: 'Could not settle.' };
    }
  }
  return { failed, results };
}
