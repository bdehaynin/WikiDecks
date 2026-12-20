import 'server-only';

import { friendIds } from './friends-feed';

/** The most friends the leaderboard's Friends filter follows. */
export const LEADERBOARD_FRIENDS_MAX = 200;

/** The viewer's accepted friends, for the leaderboard's Friends filter. */
export async function leaderboardFriendIds(viewerId: string | null): Promise<string[]> {
  if (!viewerId) return [];
  const ids = await friendIds(viewerId);
  return ids.slice(0, LEADERBOARD_FRIENDS_MAX);
}
