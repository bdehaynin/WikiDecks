/**
 * lib/profile-tabs.ts
 * ---------------------------------------------------------------------------
 * The profile's three tabs, shared by the page (which reads `?tab=`) and the
 * view (which writes it back), so a link or the back button lands on the
 * same tab.
 */

export const PROFILE_TABS = ['showcase', 'collection', 'wishlist'] as const;

export type ProfileTab = (typeof PROFILE_TABS)[number];

/** The tab named in the address, or the first tab for anything else. */
export function parseProfileTab(value: string | null | undefined): ProfileTab {
  return PROFILE_TABS.find((tab) => tab === value) ?? 'showcase';
}
