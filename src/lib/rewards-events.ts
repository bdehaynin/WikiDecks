/**
 * lib/rewards-events.ts
 * ---------------------------------------------------------------------------
 * A window event the Achievements page fires after a claim, so the menu badge
 * counting ready rewards updates at once instead of on the next page change.
 */

export const REWARDS_CHANGED_EVENT = 'wikidecks:rewards-changed';

/** Fired when a friend is added or removed, so "This week with friends" follows at once. */
export const FRIENDS_CHANGED_EVENT = 'wikidecks:friends-changed';

export function announceRewardsChanged() {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new Event(REWARDS_CHANGED_EVENT));
}
